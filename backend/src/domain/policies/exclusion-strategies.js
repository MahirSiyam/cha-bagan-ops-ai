import { EXCLUSION_SPEC_FACTORIES } from './exclusion-specifications.js';

/**
 * Strategy pattern: select which exclusion specifications are active
 * from versioned SLO configuration without code changes.
 *
 * @param {string[]} ruleIds
 * @returns {import('./exclusion-specifications.js').ExclusionSpecification[]}
 */
export function createExclusionStrategy(ruleIds) {
  const unique = [...new Set(ruleIds ?? [])];
  /** @type {import('./exclusion-specifications.js').ExclusionSpecification[]} */
  const specs = [];
  for (const ruleId of unique) {
    const factory = EXCLUSION_SPEC_FACTORIES[ruleId];
    if (!factory) {
      throw new Error(`Unknown exclusion rule: ${ruleId}`);
    }
    specs.push(factory());
  }
  return specs;
}
