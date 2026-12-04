import { evaluateSli } from '../../domain/engines/sli.engine.js';
import { DependencyUnavailableError } from '../../domain/errors/http-domain-error.js';

/**
 * @param {{
 *   sloEvaluations: import('../ports/out/slo-evaluation-repository.js').SloEvaluationRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createEvaluateSli(deps) {
  /**
   * @param {{
   *   runId: string,
   *   sloConfigId: string,
   *   serviceId: string,
   *   windowStart: string,
   *   windowEnd: string,
   *   objective: number,
   *   exclusionRules: string[],
   *   observations?: any[],
   *   source?: 'REQUESTS'|'METRICS',
   *   metricCounts?: import('../../domain/engines/sli.engine.js').MetricWindowCounts,
   *   assumptions?: Record<string, unknown>,
   *   persist?: boolean,
   * }} input
   */
  return async function evaluateSliUseCase(input) {
    if (!deps.sloEvaluations) {
      throw new DependencyUnavailableError('SLO evaluation store unavailable');
    }

    const result = evaluateSli({
      serviceId: input.serviceId,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      objective: input.objective,
      exclusionRules: input.exclusionRules,
      observations: input.observations,
      source: input.source,
      metricCounts: input.metricCounts,
      assumptions: input.assumptions,
    });

    /** @type {any} */
    let persisted = null;
    if (input.persist !== false && result.userVisibleSli) {
      persisted = await deps.sloEvaluations.saveSliEvaluation({
        runId: input.runId,
        sloConfigId: input.sloConfigId,
        windowStart: result.windowStart,
        windowEnd: result.windowEnd,
        source: result.source,
        coverage: result.coverage,
        observedCount: result.observedCount,
        eligibleCount: result.eligibleCount,
        successCount: result.successCount,
        failureCount: result.failureCount,
        rawErrorRate: result.rawErrorRate,
        sli: result.sli,
        burnRate: result.burnRate,
        exclusions: result.exclusions,
        counterfactuals: result.counterfactuals,
        assumptions: result.assumptions,
      });

      if (deps.audit) {
        await deps.audit.append({
          incidentId: null,
          eventType: 'sli.evaluated',
          actorId: null,
          actorLabel: 'slo-engine',
          entityType: 'sli_evaluation',
          entityId: persisted.id,
          note: `SLI evaluation for ${input.serviceId}`,
          beforeState: null,
          afterState: { sli: result.sli, eligibleCount: result.eligibleCount },
        });
      }
    }

    return { result, evaluationId: persisted?.id ?? null, evaluatedAt: deps.clock.nowIso() };
  };
}
