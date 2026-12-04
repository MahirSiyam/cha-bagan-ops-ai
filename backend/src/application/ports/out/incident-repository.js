/**
 * Output port: persistence for incident aggregates (not an ES store).
 *
 * @typedef {object} IncidentRecord
 * @property {string} id
 * @property {string} runId
 * @property {string} serviceId
 * @property {string} summary
 * @property {string} fingerprint
 * @property {string} category
 * @property {string} severity
 * @property {string} severityReason
 * @property {string} status
 * @property {string} decisionStatus
 * @property {string|null} recurrenceOf
 * @property {string} detectedAt
 * @property {string} updatedAt
 * @property {string} statusEnteredAt
 * @property {number} version
 *
 * @typedef {object} IncidentRepository
 * @property {(id: string) => Promise<IncidentRecord|null>} findById
 * @property {(incident: IncidentRecord) => Promise<IncidentRecord>} save
 * @property {(filter?: { runId?: string, status?: string, serviceId?: string }) => Promise<IncidentRecord[]>} list
 * @property {(runId: string, fingerprint: string) => Promise<IncidentRecord|null>} findOpenByFingerprint
 * @property {(runId: string, fingerprint: string) => Promise<IncidentRecord|null>} [findLatestByFingerprint] newest incident (any status) for recurrence linking
 */

export {};
