/**
 * Correlation of aggregate metrics (Prometheus) and per-request logs (Loki).
 *
 * Rules enforced here (pure, no I/O):
 *  1. Metrics are authoritative for traffic volume and rates; logs are used for
 *     classification context and investigation.
 *  2. An error rate is never derived from error logs alone: without aggregate totals a
 *     logs-only path is allowed only when explicitly enabled AND the logs prove the
 *     denominator (successful requests are present).
 *  3. The same failure is never counted twice: log records are de-duplicated by request
 *     identity, and log records never feed the metrics counts.
 *  4. Not enough evidence → an explicit insufficient-evidence result, never an incident.
 */

/**
 * @typedef {object} CorrelationInput
 * @property {import('./aggregate-telemetry.engine.js').AggregateEvaluation|null} aggregate  null: Prometheus unavailable
 * @property {Array<Record<string, any>>} observations   normalized request observations (from logs)
 * @property {boolean} [allowLogOnly]
 * @property {string[]} [exclusionRules]
 *
 * @typedef {object} CorrelationResult
 * @property {'METRICS'|'REQUESTS'|'NONE'} source
 * @property {null|{ code: string, reasons: string[] }} insufficient
 * @property {Array<Record<string, any>>} observations           de-duplicated
 * @property {number} duplicatesCollapsed
 * @property {{ total: number, successes: number, failures: number, byPod: Record<string, number>, categories: Record<string, number> }} logSummary
 * @property {Array<{ pod: string, version: string|null, requests: number, serverFailures: number, eligibleFailures: number }>} pods
 * @property {null|{ pod: string, share: number, failures: number }} singlePodFailure
 * @property {string[]} warnings
 */

/**
 * @param {Array<Record<string, any>>} observations
 */
export function dedupeObservations(observations) {
  /** @type {Map<string, Record<string, any>>} */
  const seen = new Map();
  for (const o of observations) {
    const identity = o.requestKey
      ? `req:${o.requestKey}:${o.attemptNumber ?? 1}`
      : o.traceId
        ? `trace:${o.traceId}:${o.route}:${o.observedAt}`
        : `obs:${o.observationKey}`;
    if (!seen.has(identity)) seen.set(identity, o);
  }
  return { observations: [...seen.values()], duplicatesCollapsed: observations.length - seen.size };
}

/**
 * Share of failures concentrated in one pod (Scenario E style evidence).
 * @param {Array<{ pod: string, serverFailures: number }>} pods
 * @param {number} [minShare]
 */
export function detectSinglePodFailure(pods, minShare = 0.9) {
  const failing = pods.filter((p) => p.serverFailures > 0);
  const total = failing.reduce((n, p) => n + p.serverFailures, 0);
  if (total === 0 || pods.length < 2) return null;
  const top = [...failing].sort((a, b) => b.serverFailures - a.serverFailures)[0];
  const share = top.serverFailures / total;
  return share >= minShare ? { pod: top.pod, share, failures: top.serverFailures } : null;
}

/**
 * @param {CorrelationInput} input
 * @returns {CorrelationResult}
 */
export function correlateTelemetry(input) {
  const warnings = [];
  const { observations, duplicatesCollapsed } = dedupeObservations(input.observations ?? []);

  /** @type {Record<string, number>} */
  const byPod = {};
  /** @type {Record<string, number>} */
  const categories = {};
  let successes = 0;
  let failures = 0;
  for (const o of observations) {
    if (o.outcome === 'SUCCESS') successes += 1;
    else if (o.outcome === 'ERROR') {
      failures += 1;
      const pod = String(o.raw?.pod ?? 'unknown');
      byPod[pod] = (byPod[pod] ?? 0) + 1;
      const cat = String(o.raw?.errorCategory ?? 'uncategorized');
      categories[cat] = (categories[cat] ?? 0) + 1;
    }
  }
  const logSummary = { total: observations.length, successes, failures, byPod, categories };

  const agg = input.aggregate;
  const logPods = Object.entries(byPod).map(([pod, count]) => ({
    pod, version: null, requests: count, serverFailures: count, eligibleFailures: count,
  }));
  const pods = agg && agg.pods.length > 0 ? agg.pods : logPods;
  const singlePodFailure = detectSinglePodFailure(pods);

  if (agg?.status === 'OK') {
    const eligibleMetricFailures = agg.metricCounts?.failureCount ?? 0;
    if (failures > 0 && eligibleMetricFailures === 0 && agg.totals.serverFailures === 0) {
      warnings.push(
        'LOG_METRIC_DIVERGENCE: logs contain server failures but Prometheus shows none in this window (scrape lag or missing counter increments)',
      );
    }
    return {
      source: 'METRICS', insufficient: null, observations, duplicatesCollapsed,
      logSummary, pods, singlePodFailure, warnings,
    };
  }

  // Aggregates unusable → can logs alone prove a denominator?
  const reason = agg
    ? { code: agg.status, reasons: agg.reasons }
    : { code: 'PROMETHEUS_UNAVAILABLE', reasons: ['Prometheus did not answer; aggregate totals unknown'] };

  const aggregateMissing = !agg || agg.status === 'NO_DATA';
  if (input.allowLogOnly && aggregateMissing && observations.length > 0 && successes > 0) {
    warnings.push('LOGS_ONLY_SLI: aggregate totals unavailable; denominator taken from request logs that include successes');
    return {
      source: 'REQUESTS', insufficient: null, observations, duplicatesCollapsed,
      logSummary, pods, singlePodFailure, warnings,
    };
  }

  if (aggregateMissing && failures > 0 && successes === 0) {
    reason.reasons.push(
      'Only error logs are available: the total request count is unknown, so no error rate is computed',
    );
  }

  return {
    source: 'NONE', insufficient: reason, observations, duplicatesCollapsed,
    logSummary, pods, singlePodFailure, warnings,
  };
}
