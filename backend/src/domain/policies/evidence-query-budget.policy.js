/**
 * Investigation query budget — bounds telemetry query load (R9).
 * Pure policy; no I/O.
 *
 * @typedef {object} QueryBudgetConfig
 * @property {number} maxQueriesPerIncident
 * @property {number} maxConcurrentQueries
 * @property {number} maxReturnedRecords
 * @property {number} maxLookbackMs
 * @property {number} queryTimeoutMs
 * @property {number} maxInvestigationDurationMs
 * @property {number} maxRetryAttempts
 * @property {number} maxGraphNodes
 * @property {number} maxGraphEdges
 *
 * @typedef {object} QueryBudgetState
 * @property {number} executedQueries
 * @property {number} remainingQueries
 * @property {boolean} budgetExhausted
 * @property {number} startedAtMs
 * @property {string[]} executedFingerprints
 * @property {QueryBudgetConfig} config
 */

/** @returns {QueryBudgetConfig} */
export function defaultQueryBudgetConfig() {
  return {
    maxQueriesPerIncident: 24,
    maxConcurrentQueries: 4,
    maxReturnedRecords: 500,
    maxLookbackMs: 60 * 60_000,
    queryTimeoutMs: 2_500,
    maxInvestigationDurationMs: 5 * 60_000,
    maxRetryAttempts: 2,
    maxGraphNodes: 500,
    maxGraphEdges: 1_000,
  };
}

/**
 * @param {Partial<QueryBudgetConfig>} [overrides]
 * @param {number} [startedAtMs]
 * @returns {QueryBudgetState}
 */
export function createQueryBudgetState(overrides = {}, startedAtMs = Date.now()) {
  const config = { ...defaultQueryBudgetConfig(), ...overrides };
  return {
    executedQueries: 0,
    remainingQueries: config.maxQueriesPerIncident,
    budgetExhausted: false,
    startedAtMs,
    executedFingerprints: [],
    config,
  };
}

/**
 * Stable fingerprint for query deduplication.
 * @param {{ signalType: string, expression: string, windowStart: string, windowEnd: string, serviceId?: string }} q
 */
export function queryFingerprint(q) {
  return [
    q.signalType,
    q.serviceId ?? '',
    q.expression,
    q.windowStart,
    q.windowEnd,
  ].join('|');
}

/**
 * @param {QueryBudgetState} state
 * @param {string} fingerprint
 * @param {{ nowMs?: number }} [opts]
 * @returns {{ allowed: boolean, reason?: string, duplicate?: boolean, state: QueryBudgetState }}
 */
export function authorizeQuery(state, fingerprint, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  if (state.budgetExhausted) {
    return { allowed: false, reason: 'QUERY_BUDGET_EXHAUSTED', state };
  }
  if (state.executedQueries >= state.config.maxQueriesPerIncident) {
    return {
      allowed: false,
      reason: 'QUERY_BUDGET_EXHAUSTED',
      state: { ...state, budgetExhausted: true, remainingQueries: 0 },
    };
  }
  if (nowMs - state.startedAtMs > state.config.maxInvestigationDurationMs) {
    return {
      allowed: false,
      reason: 'INVESTIGATION_DURATION_EXCEEDED',
      state: { ...state, budgetExhausted: true, remainingQueries: 0 },
    };
  }
  if (state.executedFingerprints.includes(fingerprint)) {
    return { allowed: false, reason: 'DUPLICATE_QUERY', duplicate: true, state };
  }
  return { allowed: true, state };
}

/**
 * @param {QueryBudgetState} state
 * @param {string} fingerprint
 * @returns {QueryBudgetState}
 */
export function recordQueryExecution(state, fingerprint) {
  const executedQueries = state.executedQueries + 1;
  const remainingQueries = Math.max(0, state.config.maxQueriesPerIncident - executedQueries);
  return {
    ...state,
    executedQueries,
    remainingQueries,
    budgetExhausted: remainingQueries === 0,
    executedFingerprints: [...state.executedFingerprints, fingerprint],
  };
}

/**
 * Clamp investigation window to max lookback from end.
 * @param {string} windowStart
 * @param {string} windowEnd
 * @param {number} maxLookbackMs
 * @returns {{ windowStart: string, windowEnd: string, clamped: boolean }}
 */
export function clampInvestigationWindow(windowStart, windowEnd, maxLookbackMs) {
  const endMs = Date.parse(windowEnd);
  const startMs = Date.parse(windowStart);
  if (Number.isNaN(endMs) || Number.isNaN(startMs)) {
    return { windowStart, windowEnd, clamped: false };
  }
  const minStart = endMs - maxLookbackMs;
  if (startMs < minStart) {
    return {
      windowStart: new Date(minStart).toISOString(),
      windowEnd,
      clamped: true,
    };
  }
  return { windowStart, windowEnd, clamped: false };
}
