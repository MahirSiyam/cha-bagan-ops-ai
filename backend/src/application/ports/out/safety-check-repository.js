/**
 * @typedef {object} SafetyCheckRecord
 * @property {string} id
 * @property {string} actionId
 * @property {string} policyId
 * @property {'ALLOW'|'REQUIRE_APPROVAL'|'REFUSE'} decision
 * @property {unknown} guards
 * @property {string} reason
 * @property {string} checkedAt
 *
 * @typedef {object} SafetyCheckRepository
 * @property {(record: Omit<SafetyCheckRecord, 'id'|'checkedAt'> & { id?: string, checkedAt?: string }) => Promise<SafetyCheckRecord>} append
 * @property {(actionId: string) => Promise<SafetyCheckRecord[]>} listByAction
 * @property {(id: string) => Promise<SafetyCheckRecord|null>} findById
 */

export {};
