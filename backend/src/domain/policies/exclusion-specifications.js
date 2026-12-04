/**
 * Specification pattern for SLO exclusion rules.
 *
 * @typedef {import('../engines/telemetry-normalizer.js').NormalizedRequestObservation
 *   | {
 *       observationKey: string,
 *       requestKey?: string|null,
 *       attemptNumber: number,
 *       isCanary: boolean,
 *       meshRejected: boolean,
 *       onEdgePath: boolean,
 *       outcome: string,
 *       serviceId: string,
 *     }} ObservationLike
 *
 * @typedef {object} ExclusionSpecification
 * @property {string} ruleId
 * @property {(observation: ObservationLike) => boolean} isSatisfiedBy
 */

/** @returns {ExclusionSpecification} */
export function activeCanarySpec() {
  return {
    ruleId: 'ACTIVE_CANARY',
    isSatisfiedBy(observation) {
      return Boolean(observation.isCanary);
    },
  };
}

/** @returns {ExclusionSpecification} */
export function meshLocalRejectionSpec() {
  return {
    ruleId: 'MESH_LOCAL_REJECTION',
    isSatisfiedBy(observation) {
      return Boolean(observation.meshRejected);
    },
  };
}

/**
 * Duplicate retry attempts: same request identity with attempt_number > 1.
 * Observations without requestKey are never classified as retries.
 * @returns {ExclusionSpecification}
 */
export function duplicateRetrySpec() {
  return {
    ruleId: 'DUPLICATE_RETRY',
    isSatisfiedBy(observation) {
      const key = observation.requestKey;
      if (key == null || key === '') {
        return false;
      }
      return Number(observation.attemptNumber) > 1;
    },
  };
}

/** @returns {ExclusionSpecification} */
export function offEdgePathSpec() {
  return {
    ruleId: 'OFF_EDGE_PATH',
    isSatisfiedBy(observation) {
      return observation.onEdgePath === false;
    },
  };
}

/** @type {Record<string, () => ExclusionSpecification>} */
export const EXCLUSION_SPEC_FACTORIES = Object.freeze({
  ACTIVE_CANARY: activeCanarySpec,
  MESH_LOCAL_REJECTION: meshLocalRejectionSpec,
  DUPLICATE_RETRY: duplicateRetrySpec,
  OFF_EDGE_PATH: offEdgePathSpec,
});
