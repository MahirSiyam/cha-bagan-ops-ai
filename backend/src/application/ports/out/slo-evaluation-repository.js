/**
 * Persistence for R1 evaluation results (not Event Sourcing).
 *
 * @typedef {object} SliEvaluationRecord
 * @property {string} [id]
 * @property {string} runId
 * @property {string} sloConfigId
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {'REQUESTS'|'METRICS'} source
 * @property {'COMPLETE'|'PARTIAL'|'NO_DATA'|'SIMULATED'} coverage
 * @property {number} observedCount
 * @property {number} eligibleCount
 * @property {number} successCount
 * @property {number} failureCount
 * @property {number|null} rawErrorRate
 * @property {number|null} sli
 * @property {number|null} burnRate
 * @property {object} exclusions
 * @property {object} counterfactuals
 * @property {object} assumptions
 * @property {string|null} [bucketKey]  set by automatic detection: same bucket => upsert, not insert
 *
 * @typedef {object} BurnEvaluationRecord
 * @property {string} [id]
 * @property {string|null} [bucketKey]
 * @property {string} runId
 * @property {string} sloConfigId
 * @property {number} tier
 * @property {string} evaluatedAt
 * @property {string|null} longEvaluationId
 * @property {string|null} shortEvaluationId
 * @property {'FIRED'|'NOT_FIRED'|'INSUFFICIENT_DATA'} decision
 * @property {string} reason
 *
 * @typedef {object} ErrorBudgetSnapshotRecord
 * @property {string} [id]
 * @property {string} runId
 * @property {string} sloConfigId
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {'MEASURED'|'ESTIMATED'|'INSUFFICIENT_DATA'} basis
 * @property {number|null} eligibleRequests
 * @property {number|null} allowedFailures
 * @property {number|null} consumedFailures
 * @property {object} assumptions
 * @property {string|null} [bucketKey]
 *
 * @typedef {object} SloEvaluationRepository
 * @property {(record: SliEvaluationRecord) => Promise<SliEvaluationRecord & { id: string }>} saveSliEvaluation
 * @property {(record: BurnEvaluationRecord) => Promise<BurnEvaluationRecord & { id: string }>} saveBurnEvaluation
 * @property {(record: ErrorBudgetSnapshotRecord) => Promise<ErrorBudgetSnapshotRecord & { id: string }>} saveErrorBudgetSnapshot
 * @property {(runId: string) => Promise<SliEvaluationRecord[]>} listSliByRun
 * @property {(runId: string, page?: { limit?: number, before?: string|null, serviceId?: string|null }) => Promise<{ items: Array<SliEvaluationRecord & { id: string }>, nextCursor: string|null }>} [listSliPage]
 *   keyset pagination, newest first; cursor is the window_end ISO of the last item
 */

export {};
