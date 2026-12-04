/**
 * Immutable incident closures (ops.incident_closures).
 *
 * @typedef {object} IncidentClosureRecord
 * @property {string} id
 * @property {string} incidentId
 * @property {string} verificationId
 * @property {string} closedBy
 * @property {string} rationale
 * @property {number} budgetConsumedFailures
 * @property {number|null} budgetConsumedPercent
 * @property {'MEASURED'|'ESTIMATED'|'NOT_APPLICABLE'} budgetBasis
 * @property {string} closedAt
 *
 * @typedef {object} ClosureRepository
 * @property {(record: Omit<IncidentClosureRecord, 'id'|'closedAt'> & { id?: string, closedAt?: string }) => Promise<IncidentClosureRecord>} append
 * @property {(incidentId: string) => Promise<IncidentClosureRecord[]>} listByIncident
 * @property {(verificationId: string) => Promise<IncidentClosureRecord|null>} findByVerification
 */

export {};
