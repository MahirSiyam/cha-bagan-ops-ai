import { createHash } from 'node:crypto';
import { classifyHttpStatus, parseTelemetryBoolean } from '../../domain/engines/http-status-classification.js';
import { evaluateAggregate } from '../../domain/engines/aggregate-telemetry.engine.js';
import { logEntryToObservation } from '../../domain/engines/log-request-normalizer.js';
import { normalizeRequestObservation } from '../../domain/engines/telemetry-normalizer.js';
import { bucketKeyFor, planPollWindow, supportedBurnWindows } from '../../domain/engines/poll-window.js';
import { DEFAULT_BURN_TIERS } from '../../domain/value-objects/service-topology.js';
import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * PollTelemetry — ONE autonomous polling cycle for one service of one run.
 *
 *   lease → plan window → Prometheus aggregates ‖ Loki request logs
 *        → normalize → ingest observations (existing path) → correlate
 *        → detect (existing rules) → dedupe incident → auto-investigate (new incidents)
 *        → advance checkpoints → record execution
 *
 * Guarantees:
 *  - Mutual exclusion per (run, service) across worker instances (lease).
 *  - A checkpoint only advances for a source that answered; a truncated log read advances
 *    only to the newest line actually read, so nothing is silently lost.
 *  - Source outages are recorded as degraded health and produce NO application incident.
 *  - Missing / ambiguous evidence yields an explicit insufficient-evidence result.
 *
 * @param {{
 *   metricsQuery: import('../ports/out/metrics-query.js').MetricsQuery,
 *   logQuery: import('../ports/out/log-query.js').LogQuery,
 *   collectObservations: (input: any) => Promise<any>,
 *   evidence: import('../ports/out/evidence-repository.js').EvidenceRepository,
 *   pollState: import('../ports/out/telemetry-poll-state-repository.js').TelemetryPollStateRepository,
 *   sloConfigs: import('../ports/out/slo-config-repository.js').SloConfigRepository,
 *   correlate: ReturnType<typeof import('./correlate-telemetry.js').createCorrelateTelemetry>,
 *   detectIncidents: ReturnType<typeof import('./detect-incidents.js').createDetectIncidents>,
 *   autoInvestigate?: ((input: { incidentId: string }) => Promise<any>) | null,
 *   clock: import('../ports/out/clock.js').Clock,
 *   workerId: string,
 *   config: {
 *     mode: 'live'|'fixture',
 *     queryWindowMs: number,
 *     overlapMs: number,
 *     maxCatchUpMs: number,
 *     staleMs: number,
 *     leaseTtlMs: number,
 *     bucketMs: number,
 *     autoDetectionEnabled: boolean,
 *   },
 * }} deps
 */
export function createPollTelemetry(deps) {
  const cfg = deps.config;

  /**
   * @param {{ runId: string, serviceId: string }} input
   */
  return async function pollTelemetry(input) {
    const { runId, serviceId } = input;
    const startedAt = deps.clock.nowIso();
    const nowMs = Date.parse(startedAt);

    if (cfg.mode !== 'live' || !deps.metricsQuery.queryAggregate || !deps.logQuery.queryRequests) {
      return {
        status: /** @type {const} */ ('SKIPPED_FIXTURE_MODE'),
        runId, serviceId, executionId: null, warnings: [],
        detection: null, error: null,
      };
    }

    const leaseKey = `telemetry-poll:${runId}:${serviceId}`;
    const acquired = await deps.pollState.tryAcquireLease({
      key: leaseKey, holder: deps.workerId, ttlMs: cfg.leaseTtlMs, now: startedAt,
    });
    if (!acquired) {
      return {
        status: /** @type {const} */ ('SKIPPED_LOCKED'),
        runId, serviceId, executionId: null, warnings: [],
        detection: null, error: null,
      };
    }

    // Several instances each run their own timer. If another instance already completed a
    // cycle for this run/service within the minimum interval, polling again adds load but no
    // information (every write is idempotent anyway), so skip it.
    if ((cfg.minPollIntervalMs ?? 0) > 0) {
      const last = await deps.pollState.getCheckpoint(runId, serviceId, 'PROMETHEUS');
      if (last && nowMs - Date.parse(last.watermark) < /** @type {number} */ (cfg.minPollIntervalMs)) {
        try {
          await deps.pollState.releaseLease({ key: leaseKey, holder: deps.workerId });
        } catch {
          // expires on its own
        }
        return {
          status: /** @type {const} */ ('SKIPPED_RECENT'),
          runId, serviceId, executionId: null, warnings: [],
          detection: null, error: null,
        };
      }
    }

    // Holding the lease means no other worker is mid-cycle: close executions a crashed
    // worker left in RUNNING so the status view never shows a phantom in-flight poll.
    await deps.pollState.failOrphanedExecutions?.(
      runId, serviceId, 'interrupted: worker stopped before the cycle finished',
    );

    const execution = await deps.pollState.startExecution({
      runId, serviceId, workerId: deps.workerId, startedAt,
      windowStart: null, windowEnd: null, status: 'RUNNING',
      metricSeries: 0, logEntries: 0, observationsStored: 0,
      observationsDuplicate: 0, observationsInsufficient: 0,
      detection: {}, warnings: [], error: null,
    });

    /** @type {string[]} */
    const warnings = [];
    try {
      const configs = await deps.sloConfigs.list({ activeOnly: true });
      const config = configs.find((c) => c.serviceId === serviceId);
      if (!config) {
        await deps.pollState.finishExecution(execution.id, {
          status: 'SKIPPED_NO_SLO',
          warnings: ['No active SLO configuration for this service'],
        });
        return {
          status: /** @type {const} */ ('SKIPPED_NO_SLO'),
          runId, serviceId, executionId: execution.id,
          warnings: ['No active SLO configuration for this service'],
          detection: null, error: null,
        };
      }
      const exclusionRules = /** @type {string[]} */ (config.exclusionRules);

      const [promCp, lokiCp] = await Promise.all([
        deps.pollState.getCheckpoint(runId, serviceId, 'PROMETHEUS'),
        deps.pollState.getCheckpoint(runId, serviceId, 'LOKI'),
      ]);

      const plan = planPollWindow({
        nowMs,
        watermarkMs: lokiCp ? Date.parse(lokiCp.watermark) : null,
        queryWindowMs: cfg.queryWindowMs,
        overlapMs: cfg.overlapMs,
        maxCatchUpMs: cfg.maxCatchUpMs,
      });
      if (plan.gapMs > 0) {
        warnings.push(
          `TELEMETRY_GAP: ${Math.round(plan.gapMs / 1000)}s of log history older than the catch-up cap was not re-read`,
        );
      }
      const windowSeconds = Math.max(1, Math.round(cfg.queryWindowMs / 1000));

      // --- fetch both sources independently -------------------------------------------
      const timed = async (work) => {
        const t = Date.now();
        try {
          return { ok: true, value: await work(), ms: Date.now() - t };
        } catch (error) {
          return {
            ok: false, ms: Date.now() - t,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      };
      const [promRes, lokiRes] = await Promise.all([
        timed(() => /** @type {any} */ (deps.metricsQuery.queryAggregate)({
          service: serviceId, to: plan.to, windowSeconds, runId,
        })),
        timed(() => /** @type {any} */ (deps.logQuery.queryRequests)({
          service: serviceId, from: plan.from, to: plan.to,
        })),
      ]);

      await Promise.all([
        deps.pollState.recordSourceHealth({
          source: 'PROMETHEUS', ok: promRes.ok, latencyMs: promRes.ms,
          error: promRes.ok ? null : promRes.error, at: deps.clock.nowIso(),
        }),
        deps.pollState.recordSourceHealth({
          source: 'LOKI', ok: lokiRes.ok, latencyMs: lokiRes.ms,
          error: lokiRes.ok ? null : lokiRes.error, at: deps.clock.nowIso(),
        }),
      ]);
      if (!promRes.ok) warnings.push(`prometheus: ${promRes.error}`);
      if (!lokiRes.ok) warnings.push(`loki: ${lokiRes.error}`);

      // --- aggregate evaluation (metrics) ---------------------------------------------
      /** @type {import('../../domain/engines/aggregate-telemetry.engine.js').AggregateEvaluation|null} */
      const aggregateEval = promRes.ok
        ? evaluateAggregate(promRes.value, { exclusionRules, nowMs, staleMs: cfg.staleMs })
        : null;
      if (aggregateEval) warnings.push(...aggregateEval.reasons);

      // --- logs -> observations (existing ingestion contract) --------------------------
      const logResult = lokiRes.ok ? lokiRes.value : null;
      /** @type {Array<Record<string, unknown>>} */
      const rows = [];
      let insufficientObservations = 0;
      let foreignRun = 0;
      /** @type {Record<string, number>} */
      const missingFields = {};
      for (const entry of logResult?.entries ?? []) {
        const r = logEntryToObservation(entry, { runId, serviceId });
        if (r.ok) rows.push(r.row);
        else if (r.reason === 'FOREIGN_RUN') foreignRun += 1;
        else if (r.reason === 'MISSING_FIELDS') {
          insufficientObservations += 1;
          for (const m of r.missing ?? []) missingFields[m] = (missingFields[m] ?? 0) + 1;
        }
      }
      if (logResult?.truncated) {
        warnings.push(
          `LOKI_TRUNCATED: page budget exhausted after ${logResult.pages} pages; the checkpoint stays at the newest line read`,
        );
      }
      if (logResult && logResult.malformed > 0) {
        warnings.push(`LOKI_MALFORMED: ${logResult.malformed} non-JSON line(s) skipped`);
      }
      if (insufficientObservations > 0) {
        warnings.push(
          `INSUFFICIENT_LOG_FIELDS: ${insufficientObservations} request log(s) lacked ${Object.keys(missingFields).join(', ')} and were not converted to observations`,
        );
      }
      if (foreignRun > 0) warnings.push(`FOREIGN_RUN_LOGS: ${foreignRun} log(s) belonged to another run and were ignored`);

      /** @type {Array<Record<string, any>>} */
      const normalized = [];
      for (const row of rows) {
        try {
          normalized.push(normalizeRequestObservation(row));
        } catch (error) {
          warnings.push(`normalize: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      // Persist a bounded evidence sample: failures and excluded-class requests first (they
      // explain incidents), then successes up to the cap. Correlation above already saw ALL rows.
      const maxPersist = cfg.maxObservationsPerPoll ?? 500;
      let persistRows = rows;
      if (rows.length > maxPersist) {
        const priority = (/** @type {Record<string, any>} */ row) => {
          const c = classifyHttpStatus(row.status_code, { meshRejected: parseTelemetryBoolean(row.mesh_rejected) === true });
          return c.serverFailure || c.outcome === 'REJECTED' || parseTelemetryBoolean(row.canary) === true ? 0 : 1;
        };
        persistRows = rows
          .map((row, index) => ({ row, index, p: priority(row) }))
          .sort((a, b) => a.p - b.p || a.index - b.index)
          .slice(0, maxPersist)
          .map((x) => x.row);
        warnings.push(
          `OBSERVATIONS_SAMPLED: persisted ${persistRows.length} of ${rows.length} request logs as evidence (failures first); counts come from the aggregate source`,
        );
      }

      let observationsStored = 0;
      let observationsDuplicate = 0;
      if (persistRows.length > 0) {
        try {
          const ingest = await deps.collectObservations({
            runId, serviceId, from: plan.from, to: plan.to, observations: persistRows,
          });
          observationsStored = ingest.observationsStored;
          observationsDuplicate = ingest.duplicatesSkipped;
          // Ingestion warnings (e.g. tempo unavailable) are informational for the cycle.
          warnings.push(...(ingest.warnings ?? []));
        } catch (error) {
          warnings.push(`ingest: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      // --- correlation -----------------------------------------------------------------
      const correlation = deps.correlate({
        aggregate: aggregateEval, observations: normalized, exclusionRules,
      });
      warnings.push(...correlation.warnings);

      // --- coverage + multi-window aggregates for burn tiers ------------------------
      const hasSamples = Boolean(promRes.ok && promRes.value.series.length > 0);
      const firstSampleAt = promCp?.firstSampleAt ?? (hasSamples ? startedAt : null);
      const coverageSeconds = firstSampleAt
        ? Math.max(0, (nowMs - Date.parse(firstSampleAt)) / 1000)
        : 0;

      /** @type {Record<number, import('../../domain/engines/sli.engine.js').MetricWindowCounts>} */
      const countsByWindowSeconds = {};
      if (correlation.source === 'METRICS') {
        const tiers = config.burnTiers?.length ? config.burnTiers : DEFAULT_BURN_TIERS;
        for (const w of supportedBurnWindows(tiers, coverageSeconds)) {
          if (w === windowSeconds && aggregateEval?.metricCounts) {
            countsByWindowSeconds[w] = aggregateEval.metricCounts;
            continue;
          }
          const res = await timed(() => /** @type {any} */ (deps.metricsQuery.queryAggregate)({
            service: serviceId, to: plan.to, windowSeconds: w, runId,
          }));
          if (!res.ok) {
            warnings.push(`prometheus window ${w}s: ${res.error}`);
            continue;
          }
          const ev = evaluateAggregate(res.value, { exclusionRules, nowMs, staleMs: cfg.staleMs });
          if (ev.status === 'OK' && ev.metricCounts) countsByWindowSeconds[w] = ev.metricCounts;
        }
      }

      // --- evidence provenance (only when eligible failures are present) -----------------
      const toMs = Date.parse(plan.to);
      const bucketKey = bucketKeyFor(toMs, cfg.bucketMs);
      /** @type {string[]} */
      const evidenceIds = [];
      const sourceRefs = {
        prometheus: promRes.ok
          ? { queries: promRes.value.queries, windowSeconds, to: plan.to, series: promRes.value.series.length }
          : null,
        loki: logResult
          ? { query: logResult.query, from: plan.from, to: plan.to, entries: logResult.entries.length, pages: logResult.pages }
          : null,
      };
      if (
        aggregateEval?.status === 'OK' &&
        (aggregateEval.metricCounts?.failureCount ?? 0) > 0
      ) {
        const sourceKey = `agg:${bucketKey}:${digest({
          counts: aggregateEval.metricCounts, totals: aggregateEval.totals,
        })}`;
        try {
          const saved = await deps.evidence.append({
            runId, kind: 'METRIC', source: 'prometheus-aggregate', sourceKey, serviceId,
            observedAt: plan.to, windowStart: new Date(toMs - windowSeconds * 1000).toISOString(),
            windowEnd: plan.to, traceId: null, spanId: null, requestKey: null,
            queryLocator: sourceRefs.prometheus ?? {},
            payload: {
              kind: 'METRIC_AGGREGATE',
              status: aggregateEval.status,
              counts: aggregateEval.metricCounts,
              totals: aggregateEval.totals,
              canary: aggregateEval.canary,
              meshRejected: aggregateEval.meshRejected,
              pods: aggregateEval.pods,
              statusClasses: aggregateEval.statusClasses,
              latency: aggregateEval.latency,
              assumptions: aggregateEval.assumptions,
            },
            contentDigest: sourceKey,
          });
          evidenceIds.push(saved.id);
        } catch (error) {
          // A duplicate (same counts in the same bucket) is expected on repeated polls.
          if (!(error instanceof ConflictError)) {
            warnings.push(`evidence: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }

      // --- detection (existing deterministic rules) -------------------------------------
      /** @type {Awaited<ReturnType<typeof deps.detectIncidents>>|{ outcome: 'DISABLED' }} */
      let detection = { outcome: 'DISABLED' };
      let investigation = null;
      if (cfg.autoDetectionEnabled) {
        detection = await deps.detectIncidents({
          runId, serviceId, config,
          window: { from: new Date(toMs - windowSeconds * 1000).toISOString(), to: plan.to },
          aggregate: aggregateEval,
          countsByWindowSeconds,
          coverageSeconds,
          correlation,
          bucketKey,
          detectionContext: { evidenceIds, sourceRefs },
        });
        if (
          deps.autoInvestigate &&
          'incidentCreated' in detection &&
          detection.incidentCreated &&
          detection.incidentId
        ) {
          investigation = await deps.autoInvestigate({ incidentId: detection.incidentId });
        }
      }

      // --- checkpoints (only for sources that answered) -------------------------------
      if (promRes.ok) {
        await deps.pollState.saveCheckpoint({
          runId, serviceId, source: 'PROMETHEUS', watermark: plan.to,
          firstSampleAt: hasSamples ? startedAt : null,
        });
      }
      if (lokiRes.ok && logResult) {
        const watermark = logResult.truncated
          ? (logResult.lastTimestamp ?? plan.from)
          : plan.to;
        await deps.pollState.saveCheckpoint({
          runId, serviceId, source: 'LOKI', watermark, firstSampleAt: null,
        });
      }

      // --- status ---------------------------------------------------------------------
      /** @type {import('../ports/out/telemetry-poll-state-repository.js').PollExecutionStatus} */
      let status = 'SUCCEEDED';
      if (!promRes.ok && !lokiRes.ok) status = 'FAILED';
      else if (!promRes.ok || !lokiRes.ok) status = 'DEGRADED';
      else if ('outcome' in detection && detection.outcome === 'INSUFFICIENT_EVIDENCE'
        && correlation.insufficient?.code !== 'ZERO_TRAFFIC' && correlation.insufficient?.code !== 'NO_DATA') {
        status = 'INSUFFICIENT_EVIDENCE';
      }

      const detectionSummary = {
        outcome: detection.outcome,
        ...('outcome' in detection && detection.outcome !== 'DISABLED'
          ? {
              source: /** @type {any} */ (detection).source ?? null,
              signals: /** @type {any} */ (detection).signals ?? [],
              incidentWorthy: /** @type {any} */ (detection).incidentWorthy ?? false,
              notWorthyReason: /** @type {any} */ (detection).notWorthyReason ?? null,
              incidentId: /** @type {any} */ (detection).incidentId ?? null,
              incidentCreated: /** @type {any} */ (detection).incidentCreated ?? false,
              recurrenceOf: /** @type {any} */ (detection).recurrenceOf ?? null,
              insufficient: /** @type {any} */ (detection).insufficient ?? null,
              sli: /** @type {any} */ (detection).sli ?? null,
              eligibleCount: /** @type {any} */ (detection).eligibleCount ?? 0,
              failureCount: /** @type {any} */ (detection).failureCount ?? 0,
            }
          : {}),
        aggregateStatus: aggregateEval?.status ?? 'UNAVAILABLE',
        singlePodFailure: correlation.singlePodFailure,
        investigation,
      };

      await deps.pollState.finishExecution(execution.id, {
        status,
        windowStart: plan.from,
        windowEnd: plan.to,
        metricSeries: promRes.ok ? promRes.value.series.length : 0,
        logEntries: logResult?.entries.length ?? 0,
        observationsStored,
        observationsDuplicate,
        observationsInsufficient: insufficientObservations,
        detection: detectionSummary,
        warnings,
        error: null,
      });

      return {
        status, runId, serviceId, executionId: execution.id, warnings,
        detection: detectionSummary, error: null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        await deps.pollState.finishExecution(execution.id, {
          status: 'FAILED', warnings, error: message,
        });
      } catch {
        // execution bookkeeping must not mask the original failure
      }
      return {
        status: /** @type {const} */ ('FAILED'), runId, serviceId,
        executionId: execution.id, warnings, detection: null, error: message,
      };
    } finally {
      try {
        await deps.pollState.releaseLease({ key: leaseKey, holder: deps.workerId });
      } catch {
        // an unreleased lease simply expires after leaseTtlMs
      }
    }
  };
}

/** @param {unknown} value */
function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}
