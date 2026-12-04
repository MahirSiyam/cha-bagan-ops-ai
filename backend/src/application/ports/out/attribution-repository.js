/**
 * @typedef {object} AttributionRecord
 * @property {string} id
 * @property {string} runId
 * @property {string} incidentId
 * @property {string|null} analysisId
 * @property {string|null} revisionId
 * @property {string} causeType
 * @property {string} status
 * @property {string|null} causalServiceId
 * @property {string|null} causalComponent
 * @property {string} explanation
 * @property {unknown} ruledOut
 * @property {unknown} missingEvidence
 * @property {string|null} reviewerId
 * @property {string|null} reviewedAt
 * @property {string|null} reviewNote
 * @property {string} createdAt
 *
 * @typedef {object} AttributionRepository
 * @property {(id: string) => Promise<AttributionRecord|null>} findById
 * @property {(incidentId: string) => Promise<AttributionRecord[]>} listByIncident
 * @property {(record: Omit<AttributionRecord, 'id'|'createdAt'> & { id?: string, createdAt?: string }) => Promise<AttributionRecord>} save
 */

export {};
