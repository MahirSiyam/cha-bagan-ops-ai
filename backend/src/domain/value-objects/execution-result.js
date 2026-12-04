/**
 * Execution result value object.
 *
 * @typedef {'PENDING'|'RUNNING'|'SUCCEEDED'|'FAILED'|'REFUSED'|'COMPENSATED'} ExecutionStatus
 *
 * @typedef {object} ExecutionResult
 * @property {string} executionId
 * @property {string} actionId
 * @property {string} incidentId
 * @property {string} idempotencyKey
 * @property {string} actionDigest
 * @property {ExecutionStatus} status
 * @property {boolean} replay
 * @property {'APPLIED'|'SUPPRESSED'|'KEY_CONFLICT'|'REFUSED'|'FAILED'} disposition
 * @property {unknown} beforeState
 * @property {unknown} afterState
 * @property {unknown} outcome
 * @property {string[]} evidenceIds
 * @property {string|null} safetyCheckId
 * @property {string|null} approvalId
 * @property {string} message
 */

/**
 * @param {ExecutionResult} input
 * @returns {ExecutionResult}
 */
export function createExecutionResult(input) {
  return Object.freeze({
    executionId: input.executionId,
    actionId: input.actionId,
    incidentId: input.incidentId,
    idempotencyKey: input.idempotencyKey,
    actionDigest: input.actionDigest,
    status: input.status,
    replay: Boolean(input.replay),
    disposition: input.disposition,
    beforeState: input.beforeState ?? null,
    afterState: input.afterState ?? null,
    outcome: input.outcome ?? null,
    evidenceIds: Object.freeze([...(input.evidenceIds ?? [])]),
    safetyCheckId: input.safetyCheckId ?? null,
    approvalId: input.approvalId ?? null,
    message: input.message ?? '',
  });
}
