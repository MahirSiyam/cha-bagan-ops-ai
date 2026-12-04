/**
 * Immutable approvals (append-only).
 *
 * @typedef {object} ApprovalRecord
 * @property {string} id
 * @property {string} actionId
 * @property {string} actionDigest
 * @property {'APPROVED'|'REJECTED'|'REVOKED'} decision
 * @property {string} reviewerId
 * @property {string} rationale
 * @property {string} decidedAt
 * @property {string|null} expiresAt
 *
 * @typedef {object} ApprovalRepository
 * @property {(record: Omit<ApprovalRecord, 'id'|'decidedAt'> & { id?: string, decidedAt?: string }) => Promise<ApprovalRecord>} append
 * @property {(actionId: string) => Promise<ApprovalRecord[]>} listByAction
 */

export {};
