/**
 * Output port: detections attached to an incident (traceable to telemetry sources).
 *
 * @typedef {object} IncidentDetectionRecord
 * @property {string} [id]
 * @property {string} runId
 * @property {string} incidentId
 * @property {string} bucketKey
 * @property {string} detectedAt
 * @property {Array<Record<string, unknown>>} signals
 * @property {string|null} sliEvaluationId
 * @property {string[]} evidenceIds
 * @property {Record<string, unknown>} sourceRefs
 *
 * @typedef {object} IncidentDetectionRepository
 * @property {(record: IncidentDetectionRecord) => Promise<IncidentDetectionRecord & { id: string }>} record
 *   idempotent per (incident, bucket): a repeat updates in place
 * @property {(incidentId: string, options?: { limit?: number }) => Promise<Array<IncidentDetectionRecord & { id: string }>>} listByIncident
 *   newest first
 */

export {};
