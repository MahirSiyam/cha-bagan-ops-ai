import { createHash } from 'node:crypto';
import { DomainError } from '../errors/domain-error.js';
import { RECOVERY_LADDER } from '../policies/recovery-ladder.js';

/**
 * RemediationAction domain entity (immutable once digested).
 *
 * @typedef {object} RemediationActionEntity
 * @property {string} id
 * @property {string} incidentId
 * @property {string} planId
 * @property {number} position
 * @property {string} ladder
 * @property {string|null} targetObjectId
 * @property {string} target
 * @property {Record<string, unknown>} arguments
 * @property {string} actionDigest
 * @property {'IDEMPOTENT'|'NON_IDEMPOTENT'|'IRREVERSIBLE'} idempotency
 * @property {boolean} reversible
 * @property {unknown} blastRadius
 * @property {unknown} preconditions
 * @property {unknown} compensation
 * @property {string} expectedOutcome
 * @property {string[]} evidenceReferences
 * @property {string} riskAssessment
 * @property {boolean} requiresApproval
 * @property {string} [createdAt]
 */

/**
 * Canonical digest over exact target + arguments + ladder (immutable approval binding).
 *
 * @param {{
 *   ladder: string,
 *   target: string,
 *   arguments: Record<string, unknown>,
 * }} action
 * @returns {string}
 */
export function computeActionDigest(action) {
  const canonical = JSON.stringify({
    ladder: action.ladder,
    target: action.target,
    arguments: sortKeys(action.arguments ?? {}),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * @param {Omit<RemediationActionEntity, 'actionDigest'> & { actionDigest?: string }} input
 * @returns {RemediationActionEntity}
 */
export function createRemediationAction(input) {
  if (
    !input.ladder ||
    !RECOVERY_LADDER.includes(/** @type {any} */ (input.ladder))
  ) {
    throw new DomainError(`Invalid ladder level: ${input.ladder}`, {
      code: 'INVALID_REMEDIATION_ACTION',
    });
  }
  if (!input.target) {
    throw new DomainError('Action target is required', {
      code: 'INVALID_REMEDIATION_ACTION',
    });
  }
  if (!input.expectedOutcome) {
    throw new DomainError('expectedOutcome is required', {
      code: 'INVALID_REMEDIATION_ACTION',
    });
  }

  const arguments_ = input.arguments ?? {};
  const actionDigest =
    input.actionDigest ??
    computeActionDigest({
      ladder: input.ladder,
      target: input.target,
      arguments: arguments_,
    });

  return Object.freeze({
    id: input.id,
    incidentId: input.incidentId,
    planId: input.planId,
    position: input.position,
    ladder: input.ladder,
    targetObjectId: input.targetObjectId ?? null,
    target: input.target,
    arguments: Object.freeze({ ...arguments_ }),
    actionDigest,
    idempotency: input.idempotency,
    reversible: Boolean(input.reversible),
    blastRadius: input.blastRadius ?? {},
    preconditions: input.preconditions ?? {},
    compensation: input.compensation ?? null,
    expectedOutcome: input.expectedOutcome,
    evidenceReferences: Object.freeze([...(input.evidenceReferences ?? [])]),
    riskAssessment: input.riskAssessment ?? 'UNKNOWN',
    requiresApproval: Boolean(input.requiresApproval),
    createdAt: input.createdAt,
  });
}

/**
 * True when digests differ — previous approval must not apply.
 * @param {string} approvedDigest
 * @param {string} currentDigest
 */
export function approvalMatchesDigest(approvedDigest, currentDigest) {
  return (
    typeof approvedDigest === 'string' &&
    typeof currentDigest === 'string' &&
    approvedDigest.length > 0 &&
    approvedDigest === currentDigest
  );
}

/**
 * @param {Record<string, unknown>} value
 * @returns {Record<string, unknown>}
 */
function sortKeys(value) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const key of Object.keys(value).sort()) {
    const v = value[key];
    out[key] =
      v && typeof v === 'object' && !Array.isArray(v)
        ? sortKeys(/** @type {Record<string, unknown>} */ (v))
        : v;
  }
  return out;
}
