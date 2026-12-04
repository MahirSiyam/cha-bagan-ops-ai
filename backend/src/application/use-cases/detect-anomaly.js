import { randomUUID } from 'node:crypto';
import { detectAnomaly } from '../../domain/engines/anomaly.engine.js';
import {
  ConflictError,
  DependencyUnavailableError,
} from '../../domain/errors/http-domain-error.js';

/**
 * Deterministic anomaly detection + (optional) incident creation. No LLM.
 *
 * Incident identity: run + service + detection rule (`slo-anomaly:<service>`) while the
 * incident is not RESOLVED. The database enforces this with a unique partial index, so
 * concurrent workers cannot create duplicates; the loser of a race re-reads and reuses.
 * A failure that returns after the earlier incident was RESOLVED opens a NEW incident that
 * links back through `recurrenceOf`.
 *
 * @param {{
 *   sloEvaluations: import('../ports/out/slo-evaluation-repository.js').SloEvaluationRepository,
 *   incidents?: import('../ports/out/incident-repository.js').IncidentRepository | null,
 *   incidentDetections?: import('../ports/out/incident-detection-repository.js').IncidentDetectionRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createDetectAnomaly(deps) {
  /**
   * @param {{
   *   runId: string,
   *   sloConfigId: string,
   *   serviceId: string,
   *   evaluatedAt: string,
   *   windowStart: string,
   *   windowEnd: string,
   *   objective: number,
   *   windowDays?: number,
   *   exclusionRules: string[],
   *   observations?: any[],
   *   source?: 'REQUESTS'|'METRICS',
   *   metricCounts?: import('../../domain/engines/sli.engine.js').MetricWindowCounts,
   *   metricCountsByWindowSeconds?: Record<number, import('../../domain/engines/sli.engine.js').MetricWindowCounts>,
   *   assumptions?: Record<string, unknown>,
   *   telemetrySpanSeconds?: number,
   *   tiers?: import('../../domain/engines/burn-rate.engine.js').BurnTierConfig[],
   *   persist?: boolean,
   *   openIncidentOnDetect?: boolean,
   *   minEligibleRequests?: number,
   *   bucketKey?: string|null,
   *   auditEveryEvaluation?: boolean,
   *   detectionContext?: { evidenceIds?: string[], sourceRefs?: Record<string, unknown> },
   * }} input
   */
  return async function detectAnomalyUseCase(input) {
    if (!deps.sloEvaluations) {
      throw new DependencyUnavailableError('SLO evaluation store unavailable');
    }

    const result = detectAnomaly({
      serviceId: input.serviceId,
      evaluatedAt: input.evaluatedAt,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      objective: input.objective,
      windowDays: input.windowDays,
      exclusionRules: input.exclusionRules,
      observations: input.observations,
      source: input.source,
      metricCounts: input.metricCounts,
      metricCountsByWindowSeconds: input.metricCountsByWindowSeconds,
      assumptions: input.assumptions,
      telemetrySpanSeconds: input.telemetrySpanSeconds,
      tiers: input.tiers,
      minEligibleRequests: input.minEligibleRequests,
    });

    /** @type {string|null} */
    let incidentId = null;
    let incidentCreated = false;
    /** @type {string|null} */
    let sliEvaluationId = null;
    /** @type {string|null} */
    let recurrenceOf = null;

    if (input.persist !== false) {
      const bucketKey = input.bucketKey ?? null;

      const savedSli = await deps.sloEvaluations.saveSliEvaluation({
        runId: input.runId,
        sloConfigId: input.sloConfigId,
        windowStart: result.sli.windowStart,
        windowEnd: result.sli.windowEnd,
        source: result.sli.source,
        coverage: result.sli.coverage,
        observedCount: result.sli.observedCount,
        eligibleCount: result.sli.eligibleCount,
        successCount: result.sli.successCount,
        failureCount: result.sli.failureCount,
        rawErrorRate: result.sli.rawErrorRate,
        sli: result.sli.sli,
        burnRate: result.sli.burnRate,
        exclusions: result.sli.exclusions,
        counterfactuals: result.sli.counterfactuals,
        assumptions: {
          ...result.sli.assumptions,
          anomalySignals: result.signals,
        },
        bucketKey,
      });
      sliEvaluationId = savedSli?.id ?? null;

      await deps.sloEvaluations.saveErrorBudgetSnapshot({
        runId: input.runId,
        sloConfigId: input.sloConfigId,
        windowStart: result.budget.windowStart,
        windowEnd: result.budget.windowEnd,
        basis: result.budget.basis,
        eligibleRequests: result.budget.eligibleRequests,
        allowedFailures: result.budget.allowedFailures,
        consumedFailures: result.budget.consumedFailures,
        assumptions: result.budget.assumptions,
        bucketKey,
      });

      // burn_evaluations references the SLO config's own tiers. When the config has no
      // tiers (the engine then evaluates built-in defaults) or a subset, only persist rows
      // for tiers that really belong to the config; the rest stay in-memory in the result.
      const configuredTiers = new Set((input.tiers ?? []).map((t) => t.tier));
      for (const tier of result.burn.tiers) {
        if (!configuredTiers.has(tier.tier)) continue;
        await deps.sloEvaluations.saveBurnEvaluation({
          runId: input.runId,
          sloConfigId: input.sloConfigId,
          tier: tier.tier,
          evaluatedAt: input.evaluatedAt,
          longEvaluationId: null,
          shortEvaluationId: null,
          decision: tier.decision,
          reason: tier.reason,
          bucketKey,
        });
      }

      if (input.openIncidentOnDetect && result.incidentWorthy && deps.incidents) {
        // Incident identity: run + service + rule, while not RESOLVED.
        const fingerprint = `slo-anomaly:${input.serviceId}`;
        let existing = await deps.incidents.findOpenByFingerprint(input.runId, fingerprint);

        if (!existing) {
          const previous = deps.incidents.findLatestByFingerprint
            ? await deps.incidents.findLatestByFingerprint(input.runId, fingerprint)
            : null;
          recurrenceOf = previous?.status === 'RESOLVED' ? previous.id : null;
          try {
            const incident = await deps.incidents.save({
              id: randomUUID(),
              runId: input.runId,
              serviceId: input.serviceId,
              summary: `SLO anomaly detected on ${input.serviceId}`,
              fingerprint,
              category: 'UNKNOWN',
              severity: 'UNATTRIBUTED',
              severityReason: 'Pending impact evaluation',
              status: 'DETECTED',
              decisionStatus: 'PENDING',
              recurrenceOf,
              detectedAt: input.evaluatedAt,
              updatedAt: input.evaluatedAt,
              statusEnteredAt: input.evaluatedAt,
              version: 1,
            });
            incidentId = incident.id;
            incidentCreated = true;
          } catch (error) {
            // Another worker won the race on the unique open-incident index: reuse theirs.
            if (!(error instanceof ConflictError)) throw error;
            existing = await deps.incidents.findOpenByFingerprint(input.runId, fingerprint);
            if (!existing) throw error;
            recurrenceOf = null;
          }
        }
        if (existing) incidentId = existing.id;

        if (incidentId && deps.incidentDetections) {
          await deps.incidentDetections.record({
            runId: input.runId,
            incidentId,
            bucketKey: bucketKey ?? `eval:${input.evaluatedAt}`,
            detectedAt: input.evaluatedAt,
            signals: result.signals.map((s) => ({ code: s.code, severity: s.severity, message: s.message })),
            sliEvaluationId,
            evidenceIds: input.detectionContext?.evidenceIds ?? [],
            sourceRefs: input.detectionContext?.sourceRefs ?? {},
          });
        }
      }

      // Automatic polling would otherwise add an audit row every cycle: audit when an
      // incident is created, or on every evaluation for manual calls (previous behaviour).
      const auditEvery = input.auditEveryEvaluation !== false;
      if (deps.audit && (auditEvery || incidentCreated)) {
        await deps.audit.append({
          incidentId,
          eventType: 'anomaly.detected',
          actorId: null,
          actorLabel: 'slo-engine',
          entityType: 'anomaly',
          entityId: input.serviceId,
          note: result.incidentWorthy
            ? `Anomaly signals: ${result.signals.map((s) => s.code).join(', ')}`
            : result.anomalyDetected
              ? `Anomaly warning without incident (${result.notWorthyReason}): ${result.signals.map((s) => s.code).join(', ')}`
              : 'No anomaly signals',
          beforeState: null,
          afterState: {
            signals: result.signals,
            anomalyDetected: result.anomalyDetected,
            incidentWorthy: result.incidentWorthy,
            notWorthyReason: result.notWorthyReason,
            source: result.sli.source,
          },
        });
      }
    }

    return {
      result,
      incidentId,
      incidentCreated,
      recurrenceOf,
      sliEvaluationId,
      evaluatedAt: deps.clock.nowIso(),
    };
  };
}
