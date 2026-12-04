/**
 * Persistence for AI analysis runs (ops.ai_analysis_runs).
 *
 * @typedef {object} AiAnalysisRun
 * @property {string} id
 * @property {string} incidentId
 * @property {string} model
 * @property {string} inputDigest
 * @property {string[]} inputEvidenceIds
 * @property {'PENDING'|'RUNNING'|'SUCCEEDED'|'FAILED'|'REJECTED'|'NEEDS_REVIEW'} status
 * @property {string|null} rawOutput
 * @property {unknown|null} validatedOutput
 * @property {unknown|null} validationErrors
 * @property {string|null} errorMessage
 * @property {string} startedAt
 * @property {string|null} completedAt
 * @property {number|null} durationMs
 * @property {number|null} inputTokens
 * @property {number|null} outputTokens
 *
 * @typedef {object} AiAnalysisRepository
 * @property {(id: string) => Promise<AiAnalysisRun|null>} findById
 * @property {(incidentId: string) => Promise<AiAnalysisRun[]>} listByIncident
 * @property {(record: Omit<AiAnalysisRun, 'id'> & { id?: string }) => Promise<AiAnalysisRun>} save
 */

export {};
