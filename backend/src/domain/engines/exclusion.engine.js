import { createExclusionStrategy } from '../policies/exclusion-strategies.js';

/**
 * @typedef {import('../policies/exclusion-specifications.js').ObservationLike} ObservationLike
 *
 * @typedef {object} ExclusionEngineInput
 * @property {ObservationLike[]} observations
 * @property {string[]} exclusionRules
 * @property {boolean} [includeCounterfactuals]
 *
 * @typedef {object} ExclusionEngineResult
 * @property {Record<string, number>} ruleCounts
 * @property {number} overlappingExclusions
 * @property {number} uniqueExcluded
 * @property {number} eligibleCount
 * @property {ObservationLike[]} eligible
 * @property {ObservationLike[]} excluded
 * @property {Record<string, ObservationLike[]>} excludedByRule
 * @property {{ total: number, success: number, failure: number, successRate: number|null }} canaryHealth
 * @property {{ total: number, rejected: number, shedRate: number|null }} meshShed
 * @property {Record<string, { eligibleCount: number, successCount: number, failureCount: number, sli: number|null }>} counterfactuals
 */

/**
 * Apply Strategy + Specification exclusion rules.
 * Pure: no I/O.
 *
 * @param {ExclusionEngineInput} input
 * @returns {ExclusionEngineResult}
 */
export function evaluateExclusions(input) {
  const specs = createExclusionStrategy(input.exclusionRules ?? []);
  /** @type {Record<string, number>} */
  const ruleCounts = Object.fromEntries(specs.map((s) => [s.ruleId, 0]));
  /** @type {Record<string, ObservationLike[]>} */
  const excludedByRule = Object.fromEntries(specs.map((s) => [s.ruleId, []]));

  /** @type {ObservationLike[]} */
  const eligible = [];
  /** @type {ObservationLike[]} */
  const excluded = [];
  let overlappingExclusions = 0;

  for (const observation of input.observations ?? []) {
    const matched = specs.filter((spec) => spec.isSatisfiedBy(observation));
    if (matched.length === 0) {
      eligible.push(observation);
      continue;
    }
    excluded.push(observation);
    if (matched.length > 1) {
      overlappingExclusions += 1;
    }
    for (const spec of matched) {
      ruleCounts[spec.ruleId] += 1;
      excludedByRule[spec.ruleId].push(observation);
    }
  }

  const canary = summarizeSubset(
    (input.observations ?? []).filter((o) => o.isCanary),
  );
  const meshTotal = (input.observations ?? []).length;
  const meshRejected = (input.observations ?? []).filter((o) => o.meshRejected).length;

  /** @type {Record<string, { eligibleCount: number, successCount: number, failureCount: number, sli: number|null }>} */
  const counterfactuals = {};
  if (input.includeCounterfactuals !== false) {
    for (const spec of specs) {
      const without = evaluateExclusions({
        observations: input.observations,
        exclusionRules: specs
          .map((s) => s.ruleId)
          .filter((id) => id !== spec.ruleId),
        includeCounterfactuals: false,
      });
      const successCount = without.eligible.filter((o) => isSuccess(o)).length;
      const failureCount = without.eligible.length - successCount;
      counterfactuals[spec.ruleId] = {
        eligibleCount: without.eligible.length,
        successCount,
        failureCount,
        sli:
          without.eligible.length === 0
            ? null
            : successCount / without.eligible.length,
      };
    }
  }

  return {
    ruleCounts,
    overlappingExclusions,
    uniqueExcluded: excluded.length,
    eligibleCount: eligible.length,
    eligible,
    excluded,
    excludedByRule,
    canaryHealth: {
      total: canary.total,
      success: canary.success,
      failure: canary.failure,
      successRate: canary.total === 0 ? null : canary.success / canary.total,
    },
    meshShed: {
      total: meshTotal,
      rejected: meshRejected,
      shedRate: meshTotal === 0 ? null : meshRejected / meshTotal,
    },
    counterfactuals,
  };
}

/**
 * @param {ObservationLike} observation
 */
function isSuccess(observation) {
  return observation.outcome === 'SUCCESS';
}

/**
 * @param {ObservationLike[]} observations
 */
function summarizeSubset(observations) {
  const success = observations.filter((o) => isSuccess(o)).length;
  return {
    total: observations.length,
    success,
    failure: observations.length - success,
  };
}
