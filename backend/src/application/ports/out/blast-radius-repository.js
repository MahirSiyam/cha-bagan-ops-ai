/**
 * Persistence for blast-radius assessments (ops.blast_radius_assessments).
 *
 * @typedef {object} BlastRadiusAssessmentRecord
 * @property {string} id
 * @property {string} incidentId
 * @property {number|null} internalErrorRate
 * @property {number|null} userErrorRate
 * @property {number|null} userFailedRequests
 * @property {number|null} totalAttempts
 * @property {number|null} retryAttempts
 * @property {number|null} failedAttempts
 * @property {number|null} attemptsPerFailedRequest
 * @property {number|null} loadAmplification
 * @property {unknown} affectedServices
 * @property {unknown} affectedRoutes
 * @property {unknown} affectedPods
 * @property {unknown} affectedJourneys
 * @property {unknown} counterEvidence
 * @property {string} reason
 * @property {string} createdAt
 * @property {unknown} [calculationBasis]
 * @property {unknown} [inputEvidenceIds]
 * @property {unknown} [severitySnapshot]
 *
 * @typedef {object} BlastRadiusRepository
 * @property {(id: string) => Promise<BlastRadiusAssessmentRecord|null>} findById
 * @property {(incidentId: string) => Promise<BlastRadiusAssessmentRecord[]>} listByIncident
 * @property {(record: Omit<BlastRadiusAssessmentRecord, 'id'|'createdAt'> & { id?: string, createdAt?: string }) => Promise<BlastRadiusAssessmentRecord>} save
 */

export {};
