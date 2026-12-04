/**
 * @typedef {object} ActionExecution
 * @property {string} id
 * @property {string} incidentId
 * @property {string} actionId
 * @property {string} idempotencyKey
 * @property {string} actionDigest
 * @property {string} status
 * @property {string|null} actorId
 * @property {string} actorLabel
 * @property {string} safetyCheckId
 * @property {string|null} approvalId
 * @property {unknown} beforeState
 * @property {unknown} afterState
 * @property {unknown} outcome
 * @property {string|null} startedAt
 * @property {string|null} completedAt
 * @property {string} createdAt
 *
 * @typedef {object} ActionReplayRecord
 * @property {string} id
 * @property {string} executionId
 * @property {string} submittedKey
 * @property {string} actorLabel
 * @property {string} receivedAt
 * @property {'SUPPRESSED'|'KEY_CONFLICT'} outcome
 *
 * @typedef {object} ExecutionRepository
 * @property {(id: string) => Promise<ActionExecution|null>} findById
 * @property {(execution: Omit<ActionExecution, 'id'|'createdAt'> & { id?: string, createdAt?: string }) => Promise<ActionExecution>} save
 * @property {(incidentId: string) => Promise<ActionExecution[]>} listByIncident
 * @property {(incidentId: string, idempotencyKey: string) => Promise<ActionExecution|null>} findByIdempotencyKey
 * @property {(actionId: string) => Promise<ActionExecution|null>} findByActionId
 * @property {(record: Omit<ActionReplayRecord, 'id'|'receivedAt'> & { id?: string, receivedAt?: string }) => Promise<ActionReplayRecord>} appendReplay
 * @property {(executionId: string) => Promise<ActionReplayRecord[]>} listReplaysByExecution
 */

export {};
