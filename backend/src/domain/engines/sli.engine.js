import { DomainError } from '../errors/domain-error.js';
import { isEdgeService } from '../value-objects/service-topology.js';
import { evaluateExclusions } from './exclusion.engine.js';

/**
 * @typedef {object} MetricWindowCounts
 * @property {number} observedCount
 * @property {number} successCount
 * @property {number} failureCount
 * @property {Record<string, number>} [preExcludedByRule]
 *
 * @typedef {object} SliEngineInput
 * @property {string} serviceId
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {number} objective
 * @property {string[]} exclusionRules
 * @property {'REQUESTS'|'METRICS'} [source]
 * @property {import('../policies/exclusion-specifications.js').ObservationLike[]} [observations]
 * @property {MetricWindowCounts} [metricCounts]
 * @property {Record<string, unknown>} [assumptions]
 *
 * @typedef {object} SliEngineResult
 * @property {string} serviceId
 * @property {boolean} userVisibleSli
 * @property {'REQUESTS'|'METRICS'} source
 * @property {'COMPLETE'|'PARTIAL'|'NO_DATA'|'SIMULATED'} coverage
 * @property {number} observedCount
 * @property {number} eligibleCount
 * @property {number} successCount
 * @property {number} failureCount
 * @property {number|null} rawErrorRate
 * @property {number|null} sli
 * @property {number|null} burnRate
 * @property {object} exclusions
 * @property {object} counterfactuals
 * @property {Record<string, unknown>} assumptions
 * @property {string} windowStart
 * @property {string} windowEnd
 */

/**
 * Deterministic SLI evaluation.
 * SLI = successful eligible / total eligible.
 * Burn rate = eligible error rate / (1 - objective).  [SRE multi-window arithmetic]
 *
 * @param {SliEngineInput} input
 * @returns {SliEngineResult}
 */
export function evaluateSli(input) {
  if (!input?.serviceId) {
    throw new DomainError('serviceId is required', { code: 'INVALID_SLI_INPUT' });
  }
  if (!(input.objective > 0 && input.objective < 1)) {
    throw new DomainError('objective must be in (0,1)', { code: 'INVALID_SLI_INPUT' });
  }

  const userVisibleSli = isEdgeService(input.serviceId);
  const source = input.source ?? (input.metricCounts ? 'METRICS' : 'REQUESTS');
  const assumptions = { ...(input.assumptions ?? {}) };

  if (!userVisibleSli) {
    return {
      serviceId: input.serviceId,
      userVisibleSli: false,
      source,
      coverage: 'NO_DATA',
      observedCount: 0,
      eligibleCount: 0,
      successCount: 0,
      failureCount: 0,
      rawErrorRate: null,
      sli: null,
      burnRate: null,
      exclusions: {
        skipped: true,
        reason: 'Off-edge services do not receive user-visible SLI evaluation',
      },
      counterfactuals: {},
      assumptions,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
    };
  }

  if (source === 'METRICS') {
    return evaluateFromMetrics(input, assumptions);
  }

  return evaluateFromRequests(input, assumptions);
}

/**
 * @param {SliEngineInput} input
 * @param {Record<string, unknown>} assumptions
 * @returns {SliEngineResult}
 */
function evaluateFromRequests(input, assumptions) {
  const observations = input.observations ?? [];
  const exclusion = evaluateExclusions({
    observations,
    exclusionRules: input.exclusionRules ?? [],
  });

  const successCount = exclusion.eligible.filter((o) => o.outcome === 'SUCCESS').length;
  const failureCount = exclusion.eligible.length - successCount;
  const eligibleCount = exclusion.eligible.length;
  const observedCount = observations.length;

  const sli = eligibleCount === 0 ? null : successCount / eligibleCount;
  const rawErrorRate = eligibleCount === 0 ? null : failureCount / eligibleCount;
  const burnRate =
    rawErrorRate == null ? null : rawErrorRate / (1 - input.objective);

  return {
    serviceId: input.serviceId,
    userVisibleSli: true,
    source: 'REQUESTS',
    coverage: observedCount === 0 ? 'NO_DATA' : 'COMPLETE',
    observedCount,
    eligibleCount,
    successCount,
    failureCount,
    rawErrorRate,
    sli,
    burnRate,
    exclusions: {
      ruleCounts: exclusion.ruleCounts,
      overlappingExclusions: exclusion.overlappingExclusions,
      uniqueExcluded: exclusion.uniqueExcluded,
      canaryHealth: exclusion.canaryHealth,
      meshShed: exclusion.meshShed,
    },
    counterfactuals: exclusion.counterfactuals,
    assumptions,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
  };
}

/**
 * Metric path: uses already-aggregated eligible counts.
 * Must not be averaged with request-path results by callers.
 *
 * @param {SliEngineInput} input
 * @param {Record<string, unknown>} assumptions
 * @returns {SliEngineResult}
 */
function evaluateFromMetrics(input, assumptions) {
  const counts = input.metricCounts;
  if (!counts) {
    throw new DomainError('metricCounts required for METRICS source', {
      code: 'INVALID_SLI_INPUT',
    });
  }

  const observedCount = Number(counts.observedCount ?? 0);
  const successCount = Number(counts.successCount ?? 0);
  const failureCount = Number(counts.failureCount ?? 0);
  const eligibleCount = successCount + failureCount;

  if (
    !Number.isFinite(observedCount) ||
    !Number.isFinite(successCount) ||
    !Number.isFinite(failureCount) ||
    observedCount < 0 ||
    successCount < 0 ||
    failureCount < 0 ||
    eligibleCount > observedCount
  ) {
    throw new DomainError('Invalid metricCounts', { code: 'INVALID_SLI_INPUT' });
  }

  const sli = eligibleCount === 0 ? null : successCount / eligibleCount;
  const rawErrorRate = eligibleCount === 0 ? null : failureCount / eligibleCount;
  const burnRate =
    rawErrorRate == null ? null : rawErrorRate / (1 - input.objective);

  return {
    serviceId: input.serviceId,
    userVisibleSli: true,
    source: 'METRICS',
    coverage: observedCount === 0 ? 'NO_DATA' : 'COMPLETE',
    observedCount,
    eligibleCount,
    successCount,
    failureCount,
    rawErrorRate,
    sli,
    burnRate,
    exclusions: {
      ruleCounts: counts.preExcludedByRule ?? {},
      overlappingExclusions: 0,
      uniqueExcluded: Math.max(0, observedCount - eligibleCount),
      canaryHealth: { total: 0, success: 0, failure: 0, successRate: null },
      meshShed: { total: 0, rejected: 0, shedRate: null },
      note: 'Metric path uses pre-aggregated eligible counts; do not average with REQUESTS',
    },
    counterfactuals: {},
    assumptions,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
  };
}
