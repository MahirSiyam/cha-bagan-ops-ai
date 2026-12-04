import { evaluateBurnRate } from '../../domain/engines/burn-rate.engine.js';
import { DependencyUnavailableError } from '../../domain/errors/http-domain-error.js';

/**
 * @param {{
 *   sloEvaluations: import('../ports/out/slo-evaluation-repository.js').SloEvaluationRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createEvaluateBurnRate(deps) {
  /**
   * @param {{
   *   runId: string,
   *   sloConfigId: string,
   *   serviceId: string,
   *   evaluatedAt: string,
   *   objective: number,
   *   exclusionRules: string[],
   *   observations?: any[],
   *   source?: 'REQUESTS'|'METRICS',
   *   metricCounts?: import('../../domain/engines/sli.engine.js').MetricWindowCounts,
   *   assumptions?: Record<string, unknown>,
   *   telemetrySpanSeconds?: number,
   *   tiers?: import('../../domain/engines/burn-rate.engine.js').BurnTierConfig[],
   *   persist?: boolean,
   * }} input
   */
  return async function evaluateBurnRateUseCase(input) {
    if (!deps.sloEvaluations) {
      throw new DependencyUnavailableError('SLO evaluation store unavailable');
    }

    const result = evaluateBurnRate({
      serviceId: input.serviceId,
      evaluatedAt: input.evaluatedAt,
      objective: input.objective,
      exclusionRules: input.exclusionRules,
      observations: input.observations,
      source: input.source,
      metricCounts: input.metricCounts,
      assumptions: input.assumptions,
      telemetrySpanSeconds: input.telemetrySpanSeconds,
      tiers: input.tiers,
    });

    /** @type {string[]} */
    const persistedIds = [];

    if (input.persist !== false) {
      for (const tier of result.tiers) {
        let longId = null;
        let shortId = null;
        if (tier.longWindow?.userVisibleSli) {
          const longSaved = await deps.sloEvaluations.saveSliEvaluation({
            runId: input.runId,
            sloConfigId: input.sloConfigId,
            windowStart: tier.longWindow.windowStart,
            windowEnd: tier.longWindow.windowEnd,
            source: tier.longWindow.source,
            coverage: tier.longWindow.coverage,
            observedCount: tier.longWindow.observedCount,
            eligibleCount: tier.longWindow.eligibleCount,
            successCount: tier.longWindow.successCount,
            failureCount: tier.longWindow.failureCount,
            rawErrorRate: tier.longWindow.rawErrorRate,
            sli: tier.longWindow.sli,
            burnRate: tier.longWindow.burnRate,
            exclusions: tier.longWindow.exclusions,
            counterfactuals: tier.longWindow.counterfactuals,
            assumptions: tier.longWindow.assumptions,
          });
          longId = longSaved.id;
        }
        if (tier.shortWindow?.userVisibleSli) {
          const shortSaved = await deps.sloEvaluations.saveSliEvaluation({
            runId: input.runId,
            sloConfigId: input.sloConfigId,
            windowStart: tier.shortWindow.windowStart,
            windowEnd: tier.shortWindow.windowEnd,
            source: tier.shortWindow.source,
            coverage: tier.shortWindow.coverage,
            observedCount: tier.shortWindow.observedCount,
            eligibleCount: tier.shortWindow.eligibleCount,
            successCount: tier.shortWindow.successCount,
            failureCount: tier.shortWindow.failureCount,
            rawErrorRate: tier.shortWindow.rawErrorRate,
            sli: tier.shortWindow.sli,
            burnRate: tier.shortWindow.burnRate,
            exclusions: tier.shortWindow.exclusions,
            counterfactuals: tier.shortWindow.counterfactuals,
            assumptions: tier.shortWindow.assumptions,
          });
          shortId = shortSaved.id;
        }

        const burnSaved = await deps.sloEvaluations.saveBurnEvaluation({
          runId: input.runId,
          sloConfigId: input.sloConfigId,
          tier: tier.tier,
          evaluatedAt: input.evaluatedAt,
          longEvaluationId: longId,
          shortEvaluationId: shortId,
          decision: tier.decision,
          reason: tier.reason,
        });
        persistedIds.push(burnSaved.id);

        if (deps.audit && tier.decision === 'FIRED') {
          await deps.audit.append({
            incidentId: null,
            eventType: 'burn.tier_fired',
            actorId: null,
            actorLabel: 'slo-engine',
            entityType: 'burn_evaluation',
            entityId: burnSaved.id,
            note: `Burn tier ${tier.tier} fired for ${input.serviceId}`,
            beforeState: null,
            afterState: { tier: tier.tier, decision: tier.decision },
          });
        }
      }
    }

    return { result, persistedIds, evaluatedAt: deps.clock.nowIso() };
  };
}
