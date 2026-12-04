/**
 * @typedef {object} RemediationPlan
 * @property {string} id
 * @property {string} incidentId
 * @property {number} version
 * @property {string} status
 * @property {string} summary
 * @property {string} createdAt
 *
 * @typedef {object} RemediationActionRecord
 * @property {string} id
 * @property {string} incidentId
 * @property {string} planId
 * @property {number} position
 * @property {string} ladder
 * @property {string|null} targetObjectId
 * @property {string} target
 * @property {Record<string, unknown>} arguments
 * @property {string} actionDigest
 * @property {string} idempotency
 * @property {boolean} reversible
 * @property {unknown} blastRadius
 * @property {unknown} preconditions
 * @property {unknown} compensation
 * @property {string} expectedOutcome
 * @property {string} createdAt
 *
 * @typedef {object} RemediationRepository
 * @property {(id: string) => Promise<RemediationPlan|null>} findPlanById
 * @property {(incidentId: string) => Promise<RemediationPlan[]>} listPlansByIncident
 * @property {(plan: Omit<RemediationPlan, 'id'|'createdAt'> & { id?: string, createdAt?: string }) => Promise<RemediationPlan>} savePlan
 * @property {(action: Omit<RemediationActionRecord, 'id'|'createdAt'> & { id?: string, createdAt?: string }) => Promise<RemediationActionRecord>} appendAction
 * @property {(planId: string) => Promise<RemediationActionRecord[]>} listActionsByPlan
 * @property {(actionId: string) => Promise<RemediationActionRecord|null>} findActionById
 */

export {};
