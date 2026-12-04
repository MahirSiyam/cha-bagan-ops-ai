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

    return {
      result,
      readable: toReadableBudget(result),
      snapshotId: persisted?.id ?? null,
      evaluatedAt: deps.clock.nowIso(),
    };
  };
}

/**
 * Presentation helpers for APIs/UI — does not change engine math.
 * @param {ReturnType<typeof calculateErrorBudget>} result
 */
function toReadableBudget(result) {
  const pct = (rate, digits = 2) =>
    rate == null || !Number.isFinite(Number(rate))
      ? null
      : `${(Number(rate) * 100).toFixed(digits)}%`;

  const allowed = result.allowedFailures;
  const remaining = result.remainingFailures;
  const remainingFraction =
    allowed != null && allowed > 0 && remaining != null
      ? remaining / allowed
      : null;

  const consumedOfBudget =
    result.consumedPercent == null || !Number.isFinite(result.consumedPercent)
      ? null
      : result.consumedPercent;

  return {
    objectivePercent: pct(result.objective, 2),
    allowedErrorRatePercent: pct(
      result.objective != null ? 1 - result.objective : null,
      3,
    ),
    /** Remaining error budget as % of allowance (0% = exhausted). */
    remainingBudgetPercent:
      remainingFraction == null
        ? null
        : remainingFraction <= 0
          ? '0% (exhausted)'
          : pct(remainingFraction, 1),
    /** How much of the allowance was used (can exceed 100% when over budget). */
    consumedOfBudgetPercent:
      consumedOfBudget == null
        ? null
        : consumedOfBudget > 1000
          ? `>${(1000).toFixed(0)}% (severely over budget)`
          : `${consumedOfBudget.toFixed(1)}%`,
    remainingFraction,
    summary:
      result.basis === 'INSUFFICIENT_DATA'
        ? result.reason ?? 'Insufficient data'
        : remaining != null && remaining < 0
          ? `Over budget — consumed ${result.consumedFailures} of ~${Number(allowed).toFixed(3)} allowed failures (${pct(result.objective)} SLO)`
          : `Within budget — ${pct(remainingFraction, 1)} remaining at ${pct(result.objective)} SLO`,
  };
}
