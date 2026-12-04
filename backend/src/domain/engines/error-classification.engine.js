import { DomainError } from '../errors/domain-error.js';
import { isErrorCategory } from '../value-objects/error-category.js';
import { isMeshTrafficMechanism } from '../policies/mesh-semantics.js';

/**
 * Classify errors using evidence semantics — never HTTP status alone.
 *
 * @typedef {object} ClassificationInput
 * @property {number|null} [statusCode]
 * @property {boolean} [meshRejected]
 * @property {boolean} [isCanary]
 * @property {string[]} [responseFlags]
 * @property {string[]} [logSignals]
 * @property {string[]} [traceStatuses]
 * @property {string} [proposedMechanism]
 * @property {string} [proposedCategory]
 *
 * @typedef {object} ClassificationResult
 * @property {import('../value-objects/error-category.js').ErrorCategory} category
 * @property {boolean} createsInfrastructureIncident
 * @property {string} rationale
 * @property {string[]} signalsUsed
 */

/**
 * @param {ClassificationInput} input
 * @returns {ClassificationResult}
 */
export function classifyError(input) {
  /** @type {string[]} */
  const signalsUsed = [];
  const flags = [...(input.responseFlags ?? []), ...(input.logSignals ?? [])].map(
    (s) => String(s).toLowerCase(),
  );
  const traces = (input.traceStatuses ?? []).map((s) => String(s).toLowerCase());

  if (input.meshRejected || flags.some((f) => f.includes('rate_limit') || f.includes('shed'))) {
    signalsUsed.push('mesh_rejection_or_rate_limit');
    return {
      category: 'MESH_TRAFFIC_EVENT',
      createsInfrastructureIncident: true,
      rationale: 'Mesh local rejection / rate-limit shedding signals present',
      signalsUsed,
    };
  }

  if (
    flags.some((f) => f.includes('eject') || f.includes('outlier')) ||
    input.proposedMechanism === 'HOST_EJECTION'
  ) {
    signalsUsed.push('host_ejection');
    return {
      category: 'MESH_TRAFFIC_EVENT',
      createsInfrastructureIncident: true,
      rationale: 'Host ejection / outlier detection signals present',
      signalsUsed,
    };
  }

  if (
    flags.some(
      (f) =>
        f.includes('invalid_argument') ||
        f.includes('failed_precondition') ||
        f.includes('user_error') ||
        f.includes('validation'),
    )
  ) {
    signalsUsed.push('user_side_validation');
    return {
      category: 'USER_ERROR',
      createsInfrastructureIncident: false,
      rationale:
        'User-side validation / client error signals; explain without auto-creating infra incident',
      signalsUsed,
    };
  }

  if (
    flags.some(
      (f) =>
        f.includes('pool') ||
        f.includes('pending') ||
        f.includes('deadline') ||
        f.includes('upstream') ||
        f.includes('unavailable'),
    ) ||
    traces.some((t) => t.includes('deadline') || t.includes('unavailable'))
  ) {
    signalsUsed.push('upstream_or_pool_failure');
    return {
      category: 'INTERNAL_SYSTEM_ERROR',
      createsInfrastructureIncident: true,
      rationale: 'Upstream / pool / deadline signals indicate internal system error',
      signalsUsed,
    };
  }

  if (input.isCanary && flags.some((f) => f.includes('canary'))) {
    signalsUsed.push('canary_failure');
    return {
      category: 'INTERNAL_SYSTEM_ERROR',
      createsInfrastructureIncident: true,
      rationale: 'Canary failure signals present',
      signalsUsed,
    };
  }

  if (input.proposedCategory && isErrorCategory(input.proposedCategory)) {
    if (
      input.proposedMechanism &&
      isMeshTrafficMechanism(input.proposedMechanism) &&
      input.proposedCategory !== 'MESH_TRAFFIC_EVENT'
    ) {
      throw new DomainError(
        'Mesh traffic mechanisms must classify as MESH_TRAFFIC_EVENT',
        { code: 'INVALID_CLASSIFICATION' },
      );
    }
    signalsUsed.push('proposed_with_non_status_evidence');
    return {
      category: input.proposedCategory,
      createsInfrastructureIncident: input.proposedCategory !== 'USER_ERROR',
      rationale: 'Accepted proposed category backed by non-status evidence context',
      signalsUsed,
    };
  }

  // HTTP status alone is insufficient — remain UNKNOWN.
  if (input.statusCode != null) {
    signalsUsed.push('status_code_ignored_as_sole_signal');
  }

  return {
    category: 'UNKNOWN',
    createsInfrastructureIncident: false,
    rationale:
      'Insufficient non-status evidence to classify; HTTP status alone is not used',
    signalsUsed,
  };
}
