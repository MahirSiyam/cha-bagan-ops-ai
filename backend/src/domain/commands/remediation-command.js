import { DomainError } from '../errors/domain-error.js';

/**
 * Command pattern — remediation execution intent (saga-compatible).
 *
 * @typedef {object} RemediationCommand
 * @property {string} commandId
 * @property {'EXECUTE'|'COMPENSATE'} kind
 * @property {string} incidentId
 * @property {string} actionId
 * @property {string} actionDigest
 * @property {string} idempotencyKey
 * @property {string} ladder
 * @property {string} target
 * @property {Record<string, unknown>} arguments
 * @property {unknown} compensation
 * @property {string|null} actorId
 * @property {string} actorLabel
 * @property {boolean} dryRun
 * @property {string} createdAt
 */

/**
 * @param {Omit<RemediationCommand, 'kind'|'dryRun'|'createdAt'> & {
 *   kind?: 'EXECUTE'|'COMPENSATE',
 *   dryRun?: boolean,
 *   createdAt?: string,
 * }} input
 * @returns {RemediationCommand}
 */
export function createRemediationCommand(input) {
  if (!input.commandId) {
    throw new DomainError('commandId is required', { code: 'INVALID_COMMAND' });
  }
  if (!input.incidentId || !input.actionId) {
    throw new DomainError('incidentId and actionId are required', {
      code: 'INVALID_COMMAND',
    });
  }
  if (!input.actionDigest) {
    throw new DomainError('actionDigest is required', { code: 'INVALID_COMMAND' });
  }
  if (!input.idempotencyKey) {
    throw new DomainError('idempotencyKey is required', {
      code: 'INVALID_COMMAND',
    });
  }

  return Object.freeze({
    commandId: input.commandId,
    kind: input.kind ?? 'EXECUTE',
    incidentId: input.incidentId,
    actionId: input.actionId,
    actionDigest: input.actionDigest,
    idempotencyKey: input.idempotencyKey,
    ladder: input.ladder,
    target: input.target,
    arguments: Object.freeze({ ...(input.arguments ?? {}) }),
    compensation: input.compensation ?? null,
    actorId: input.actorId ?? null,
    actorLabel: input.actorLabel,
    dryRun: Boolean(input.dryRun),
    createdAt: input.createdAt ?? new Date().toISOString(),
  });
}

/**
 * Idempotency key must bind to the exact digest — reject reuse for different args.
 * @param {string} storedDigest
 * @param {string} submittedDigest
 */
export function assertIdempotencyDigestMatch(storedDigest, submittedDigest) {
  if (storedDigest !== submittedDigest) {
    throw new DomainError(
      'Idempotency key already bound to a different action digest',
      { code: 'IDEMPOTENCY_KEY_CONFLICT' },
    );
  }
}
