import { validateAttribution } from '../../domain/engines/attribution-validation.engine.js';

/**
 * ValidateAttribution — semantic validation independent of Zod structure checks.
 *
 * @param {object} [_deps]
 */
export function createValidateAttribution(_deps = {}) {
  /**
   * @param {{
   *   candidate: import('../../domain/engines/attribution-validation.engine.js').CandidateAttribution,
   *   incidentId: string,
   *   symptomaticServiceId: string,
   *   bundle: import('../../domain/engines/evidence-correlation.engine.js').EvidenceBundle,
   *   knownEvidenceIds?: string[],
   *   revisionsById?: Record<string, object>,
   * }} input
   */
  return async function validateAttributionUseCase(input) {
    const result = validateAttribution(input.candidate, {
      incidentId: input.incidentId,
      symptomaticServiceId: input.symptomaticServiceId,
      bundle: input.bundle,
      knownEvidenceIds: input.knownEvidenceIds ?? input.bundle.matchedEvidenceIds,
      revisionsById: input.revisionsById,
    });

    return result;
  };
}
