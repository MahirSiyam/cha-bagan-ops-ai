import { calculateErrorBudget } from '../../domain/engines/error-budget.engine.js';
import { DependencyUnavailableError } from '../../domain/errors/http-domain-error.js';

/**
 * @param {{
 *   sloEvaluations: import('../ports/out/slo-evaluation-repository.js').SloEvaluationRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createCalculateErrorBudget(deps) {
  /**
   * @param {{
   *   runId: string,
   *   sloConfigId: string,
   *   serviceId: string,
   *   windowStart: string,
   *   windowEnd: string,
   *   objective?: number,
   *   windowDays?: number,
   *   exclusionRules: string[],
   *   observations?: any[],
   *   source?: 'REQUESTS'|'METRICS',
   *   metricCounts?: import('../../domain/engines/sli.engine.js').MetricWindowCounts,
   *   assumptions?: Record<string, unknown>,
   *   telemetrySpanSeconds?: number,
   *   persist?: boolean,
   * }} input
   */
  return async function calculateErrorBudgetUseCase(input) {
    if (!deps.sloEvaluations) {
      throw new DependencyUnavailableError('SLO evaluation store unavailable');
    }

    const result = calculateErrorBudget({
      serviceId: input.serviceId,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      objective: input.objective,
      windowDays: input.windowDays,
      exclusionRules: input.exclusionRules,
      observations: input.observations,
      source: input.source,
      metricCounts: input.metricCounts,
      assumptions: input.assumptions,
      telemetrySpanSeconds: input.telemetrySpanSeconds,
    });

    /** @type {any} */
    let persisted = null;
    if (input.persist !== false) {
      persisted = await deps.sloEvaluations.saveErrorBudgetSnapshot({
        runId: input.runId,
        sloConfigId: input.sloConfigId,
        windowStart: result.windowStart,
        windowEnd: result.windowEnd,
        basis: result.basis,
        eligibleRequests: result.eligibleRequests,
        allowedFailures: result.allowedFailures,
        consumedFailures: result.consumedFailures,
        assumptions: result.assumptions,
      });

      if (deps.audit) {
        await deps.audit.append({
          incidentId: null,
          eventType: 'error_budget.calculated',
          actorId: null,
          actorLabel: 'slo-engine',
          entityType: 'error_budget_snapshot',
          entityId: persisted.id,
          note: `Error budget ${result.basis} for ${input.serviceId}`,
          beforeState: null,
          afterState: {
            basis: result.basis,
            consumedPercent: result.consumedPercent,
          },
        });
      }
    }

    return { result, snapshotId: persisted?.id ?? null, evaluatedAt: deps.clock.nowIso() };
  };
}
