/**
 * Immutable evidence catalog (ops.evidence_records).
 *
 * @typedef {object} EvidenceRecord
 * @property {string} id
 * @property {string} runId
 * @property {string} kind
 * @property {string} source
 * @property {string} sourceKey
 * @property {string|null} serviceId
 * @property {string} observedAt
 * @property {string|null} windowStart
 * @property {string|null} windowEnd
 * @property {string|null} traceId
 * @property {string|null} spanId
 * @property {string|null} requestKey
 * @property {Record<string, unknown>} queryLocator
 * @property {Record<string, unknown>} payload
 * @property {string|null} contentDigest
 * @property {string} createdAt
 *
 * @typedef {object} EvidenceRepository
 * @property {(record: Omit<EvidenceRecord, 'id'|'createdAt'> & { id?: string, createdAt?: string }) => Promise<EvidenceRecord>} append
 * @property {(id: string) => Promise<EvidenceRecord|null>} findById
 * @property {(runId: string, filter?: { kind?: string, serviceId?: string, from?: string, to?: string, limit?: number }) => Promise<EvidenceRecord[]>} listByRun
 */

export {};
