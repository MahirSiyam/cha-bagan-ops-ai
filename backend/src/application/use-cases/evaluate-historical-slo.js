import { evaluateHistoricalSlo } from '../../domain/engines/historical-slo.engine.js';
import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * EvaluateHistoricalSLO — load telemetry (caller-supplied), evaluate, persist, emit events.
 *
 * @param {{
 *   sloEvaluations?: import('../ports/out/slo-evaluation-repository.js').SloEvaluationRepository|null,
 *   sloAlerts?: import('../ports/out/slo-alert-repository.js').SloAlertRepository|null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore|null,
 *   outbox?: import('../ports/out/outbox-repository.js').OutboxRepository|null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createEvaluateHistoricalSlo(deps) {
  /**
   * @param {import('../../domain/engines/historical-slo.engine.js').HistoricalSloInput & {
   *   runId?: string,
   *   sloConfigId?: string,
   *   persist?: boolean,
   * }} input
   */
  return async function evaluateHistoricalSloUseCase(input) {
    const result = evaluateHistoricalSlo({
      ...input,
      evaluatedAt: input.evaluatedAt || deps.clock.nowIso(),
    });

    /** @type {any} */
    let evaluationId = null;
    if (input.persist !== false && input.runId && input.sloConfigId && deps.sloEvaluations) {
      const saved = await deps.sloEvaluations.saveSliEvaluation({
        runId: input.runId,
        sloConfigId: input.sloConfigId,
        windowStart: result.windowStart,
        windowEnd: result.windowEnd,
        source: result.availability.source,
        coverage:
          result.evaluationStatus === 'NO_DATA'
            ? 'NO_DATA'
            : result.evaluationStatus === 'PARTIAL' || result.evaluationStatus === 'LOW_TRAFFIC'
              ? 'PARTIAL'
              : result.availability.coverage,
        observedCount: result.availability.observedCount,
        eligibleCount: result.availability.eligibleCount,
        successCount: result.availability.successCount,
        failureCount: result.availability.failureCount,
        rawErrorRate: result.availability.rawErrorRate,
        sli: result.availability.selectedSli ?? result.availability.sli,
        burnRate: result.availability.burnRate,
        exclusions: result.availability.exclusions,
        counterfactuals: result.availability.counterfactuals,
        assumptions: {
          ...result.availability.assumptions,
          evaluationStatus: result.evaluationStatus,
          budgetingStrategy: result.budgetingStrategy,
          configVersion: result.configVersion,
          coveragePercent: result.coverage.coveragePercent,
          counterResetCount: result.counters.resetCount,
          domainEvents: result.domainEvents,
        },
      });
      evaluationId = saved?.id ?? null;
    }

    if (deps.sloAlerts && input.sloConfigId) {
      await syncAlerts(deps.sloAlerts, input, result, evaluationId);
    }

    if (deps.audit) {
      await deps.audit.append({
        incidentId: null,
        eventType: 'slo_evaluated',
        actorId: null,
        actorLabel: 'slo-engine',
        entityType: 'sli_evaluation',
        entityId: evaluationId,
        note: `Historical SLO evaluation for ${input.serviceId}`,
        beforeState: null,
        afterState: {
          evaluationStatus: result.evaluationStatus,
          sli: result.availability.sli,
          domainEvents: result.domainEvents,
        },
      });
    }

    if (deps.outbox && result.domainEvents.length) {
      for (const eventType of result.domainEvents) {
        if (eventType === 'slo_evaluated') continue;
        try {
          await deps.outbox.enqueue({
            aggregateId: input.sloConfigId ?? input.serviceId,
            eventType,
            payload: {
              serviceId: input.serviceId,
              evaluationStatus: result.evaluationStatus,
              evaluatedAt: result.evaluatedAt,
            },
            dedupeKey: `${eventType}:${input.sloConfigId ?? input.serviceId}:${bucketMinute(result.evaluatedAt)}`,
          });
        } catch {
          // Dedupe collisions are expected for continuing conditions.
        }
      }
    }

    return { result, evaluationId, evaluatedAt: result.evaluatedAt };
  };
}

/** @param {string} iso */
function bucketMinute(iso) {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(Math.floor(ms / 60_000) * 60_000).toISOString();
}

/**
 * @param {import('../ports/out/slo-alert-repository.js').SloAlertRepository} alerts
 * @param {any} input
 * @param {any} result
 * @param {string|null} evaluationId
 */
async function syncAlerts(alerts, input, result, evaluationId) {
  const scope = input.sloConfigId ?? input.serviceId;

  if (result.noDataAlert.fire) {
    await alerts.upsertFiring({
      runId: input.runId ?? null,
      sloConfigId: input.sloConfigId ?? null,
      alertType: 'NO_DATA',
      scopeKey: scope,
      serviceId: input.serviceId,
      merchantId: null,
      reason: 'Insufficient telemetry coverage — NO_DATA',
      previousValidEvaluationId: evaluationId,
    });
  } else if (result.noDataAlert.clear) {
    await alerts.clear({
      sloConfigId: input.sloConfigId ?? null,
      alertType: 'NO_DATA',
      scopeKey: scope,
      reason: 'Telemetry recovered with fresh valid observation',
    });
  }

  if (result.burn.anyFired) {
    await alerts.upsertFiring({
      runId: input.runId ?? null,
      sloConfigId: input.sloConfigId ?? null,
      alertType: 'BURN',
      scopeKey: scope,
      serviceId: input.serviceId,
      merchantId: null,
      reason: result.burn.tiers.find((t) => t.decision === 'FIRED')?.reason ?? 'Burn alert fired',
      previousValidEvaluationId: evaluationId,
    });
  }

  for (const m of result.merchants.merchants) {
    if (m.status !== 'BREACHED') continue;
    await alerts.upsertFiring({
      runId: input.runId ?? null,
      sloConfigId: input.sloConfigId ?? null,
      alertType: 'MERCHANT',
      scopeKey: `${scope}:${m.merchantId}`,
      serviceId: input.serviceId,
      merchantId: m.merchantId,
      reason: `Merchant ${m.merchantId} availability breached (${m.failureCount}/${m.eligibleCount} failed)`,
      previousValidEvaluationId: evaluationId,
    });
  }

  if (
    result.latency?.sli != null &&
    input.latencyObjective != null &&
    result.latency.sli < input.latencyObjective
  ) {
    await alerts.upsertFiring({
      runId: input.runId ?? null,
      sloConfigId: input.sloConfigId ?? null,
      alertType: 'LATENCY',
      scopeKey: scope,
      serviceId: input.serviceId,
      merchantId: null,
      reason: `Latency SLI ${result.latency.sli} below objective ${input.latencyObjective}`,
      previousValidEvaluationId: evaluationId,
    });
  }
}

/**
 * ExportSLOConfiguration use case.
 * @param {{
 *   sloConfigs: import('../ports/out/slo-config-repository.js').SloConfigRepository,
 *   exportOpenSlo: (config: any) => any,
 * }} deps
 */
export function createExportSloConfiguration(deps) {
  /**
   * @param {{ sloConfigId: string }} input
   */
  return async function exportSloConfiguration(input) {
    if (!deps.sloConfigs) {
      throw new DependencyUnavailableError('SLO config store unavailable');
    }
    const config = await deps.sloConfigs.findById(input.sloConfigId);
    if (!config) {
      throw new NotFoundError(`SLO config ${input.sloConfigId} not found`);
    }
    return deps.exportOpenSlo(config);
  };
}
