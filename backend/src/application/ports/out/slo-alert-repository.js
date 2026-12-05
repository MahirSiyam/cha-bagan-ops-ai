/**
 * @typedef {object} SloAlert
 * @property {string} id
 * @property {string|null} runId
 * @property {string|null} sloConfigId
 * @property {'NO_DATA'|'BURN'|'LATENCY'|'MERCHANT'|'LOW_TRAFFIC'} alertType
 * @property {string} scopeKey
 * @property {'FIRING'|'CLEARED'} status
 * @property {string|null} serviceId
 * @property {string|null} merchantId
 * @property {string} reason
 * @property {string} firstFiredAt
 * @property {string} lastEvaluatedAt
 * @property {string|null} clearedAt
 * @property {string|null} previousValidEvaluationId
 *
 * @typedef {object} SloAlertRepository
 * @property {(input: {
 *   runId?: string|null,
 *   sloConfigId?: string|null,
 *   alertType: string,
 *   scopeKey: string,
 *   serviceId?: string|null,
 *   merchantId?: string|null,
 *   reason: string,
 *   previousValidEvaluationId?: string|null,
 * }) => Promise<SloAlert>} upsertFiring
 * @property {(input: {
 *   sloConfigId?: string|null,
 *   alertType: string,
 *   scopeKey: string,
 *   reason: string,
 * }) => Promise<SloAlert|null>} clear
 * @property {(filter?: {
 *   status?: string,
 *   serviceId?: string,
 *   merchantId?: string,
 *   alertType?: string,
 *   limit?: number,
 * }) => Promise<SloAlert[]>} list
 */

export {};
