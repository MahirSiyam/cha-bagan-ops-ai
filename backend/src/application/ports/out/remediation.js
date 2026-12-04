/**
 * Output port: execute or compensate remediation commands (saga-compatible).
 * Adapters must be idempotent. A DB transaction alone does NOT guarantee
 * exactly-once external effects — reconciliation is required for future Git/K8s adapters.
 *
 * @typedef {object} RemediationExecuteRequest
 * @property {string} actionId
 * @property {string} commandId
 * @property {string} type ladder level / command type
 * @property {Record<string, unknown>} params
 * @property {string} actionDigest
 * @property {string} idempotencyKey
 * @property {string} runId
 * @property {string|null} [targetObjectId]
 * @property {string} target
 * @property {boolean} [dryRun]
 * @property {unknown} [expectedBefore]
 * @property {number|null} [expectedVersion]
 *
 * @typedef {object} RemediationAdapterResult
 * @property {string} actionId
 * @property {string} commandId
 * @property {'proposed'|'executed'|'failed'|'compensated'|'noop'} status
 * @property {string} [message]
 * @property {unknown} [beforeState]
 * @property {unknown} [afterState]
 * @property {Record<string, unknown>} [details]
 * @property {boolean} [idempotentReplay]
 *
 * @typedef {object} Remediation
 * @property {(request: RemediationExecuteRequest) => Promise<RemediationAdapterResult>} execute
 * @property {(request: RemediationExecuteRequest) => Promise<RemediationAdapterResult>} compensate
 * @property {() => Promise<{ healthy: boolean, mode: string }>} [health]
 */

export {};
