/**
 * Immutable verifications (append-only).
 *
 * @typedef {object} VerificationRecord
 * @property {string} id
 * @property {string} runId
 * @property {string} incidentId
 * @property {string|null} executionId
 * @property {string|null} evaluationId
 * @property {boolean|null} causeRemoved
 * @property {boolean} symptomResolved
 * @property {'PASSED'|'FAILED'|'INSUFFICIENT_DATA'} result
 * @property {string} reason
 * @property {unknown} evidence
 * @property {string} verifiedAt
 *
 * @typedef {object} VerificationRepository
 * @property {(record: Omit<VerificationRecord, 'id'|'verifiedAt'> & { id?: string, verifiedAt?: string }) => Promise<VerificationRecord>} append
 * @property {(incidentId: string) => Promise<VerificationRecord[]>} listByIncident
 */

export {};
