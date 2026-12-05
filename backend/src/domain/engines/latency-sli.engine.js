import { DomainError } from '../errors/domain-error.js';

/**
 * Latency SLI engine (R8) — independent from availability.
 * Latency SLI = eligible requests completed within threshold / eligible measured.
 *
 * Histogram percentiles use classical cumulative-bucket interpolation.
 * Never average p95/p99 across instances — merge buckets first.
 *
 * @typedef {object} LatencyObservation
 * @property {number|null|undefined} latencyMs
 * @property {string} [outcome]
 * @property {boolean} [excluded]
 *
 * @typedef {object} HistogramBuckets
 * @property {Record<string, number>} counts  — le (seconds or ms) → cumulative count
 * @property {number} [sum]
 * @property {number} [count]
 * @property {'seconds'|'milliseconds'} [unit]
 */

/**
 * @param {{
 *   observations?: LatencyObservation[],
 *   histogram?: HistogramBuckets|null,
 *   thresholdMs: number,
 *   objective: number,
 *   serviceId: string,
 *   windowStart: string,
 *   windowEnd: string,
 * }} input
 */
export function evaluateLatencySli(input) {
  if (!(input.thresholdMs > 0)) {
    throw new DomainError('thresholdMs must be > 0', { code: 'INVALID_LATENCY_INPUT' });
  }
  if (!(input.objective > 0 && input.objective < 1)) {
    throw new DomainError('objective must be in (0,1)', { code: 'INVALID_LATENCY_INPUT' });
  }

  if (input.histogram) {
    return fromHistogram(input);
  }
  return fromObservations(input);
}

/**
 * @param {{
 *   observations?: LatencyObservation[],
 *   thresholdMs: number,
 *   objective: number,
 *   serviceId: string,
 *   windowStart: string,
 *   windowEnd: string,
 * }} input
 */
function fromObservations(input) {
  const measured = (input.observations ?? []).filter(
    (o) => !o.excluded && o.latencyMs != null && Number.isFinite(Number(o.latencyMs)),
  );
  const eligibleCount = measured.length;
  if (eligibleCount === 0) {
    return emptyResult(input, 'NO_DATA');
  }

  const values = measured.map((o) => Number(o.latencyMs)).sort((a, b) => a - b);
  const within = values.filter((v) => v <= input.thresholdMs).length;
  const exceeding = eligibleCount - within;
  const sli = within / eligibleCount;
  const errorRate = exceeding / eligibleCount;
  const burnRate = errorRate / (1 - input.objective);

  return {
    serviceId: input.serviceId,
    sliType: 'LATENCY',
    coverage: 'COMPLETE',
    eligibleCount,
    withinThresholdCount: within,
    exceedingThresholdCount: exceeding,
    thresholdMs: input.thresholdMs,
    objective: input.objective,
    sli,
    burnRate,
    p50Ms: percentile(values, 0.5),
    p95Ms: percentile(values, 0.95),
    p99Ms: percentile(values, 0.99),
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    source: 'OBSERVATIONS',
  };
}

/**
 * @param {{
 *   histogram: HistogramBuckets,
 *   thresholdMs: number,
 *   objective: number,
 *   serviceId: string,
 *   windowStart: string,
 *   windowEnd: string,
 * }} input
 */
function fromHistogram(input) {
  const hist = input.histogram;
  const unit = hist.unit ?? 'seconds';
  const thresholdInUnit = unit === 'seconds' ? input.thresholdMs / 1000 : input.thresholdMs;

  const edges = Object.keys(hist.counts)
    .map((k) => ({ le: Number(k), count: Number(hist.counts[k]) }))
    .filter((e) => Number.isFinite(e.le) && Number.isFinite(e.count))
    .sort((a, b) => a.le - b.le);

  if (edges.length === 0) return emptyResult(input, 'NO_DATA');

  const total = hist.count ?? edges[edges.length - 1].count;
  if (!(total > 0)) return emptyResult(input, 'NO_DATA');

  // Find cumulative count at threshold (interpolate between bucket edges).
  let within = 0;
  let prevLe = 0;
  let prevCount = 0;
  for (const edge of edges) {
    if (edge.le >= thresholdInUnit) {
      const span = edge.le - prevLe || 1;
      const frac = Math.min(1, Math.max(0, (thresholdInUnit - prevLe) / span));
      within = prevCount + (edge.count - prevCount) * frac;
      break;
    }
    prevLe = edge.le;
    prevCount = edge.count;
    within = edge.count;
  }
  if (thresholdInUnit >= edges[edges.length - 1].le) {
    within = edges[edges.length - 1].count;
  }

  within = Math.min(total, Math.max(0, within));
  const exceeding = total - within;
  const sli = within / total;
  const burnRate = exceeding / total / (1 - input.objective);
  const scale = unit === 'seconds' ? 1000 : 1;

  return {
    serviceId: input.serviceId,
    sliType: 'LATENCY',
    coverage: 'COMPLETE',
    eligibleCount: total,
    withinThresholdCount: within,
    exceedingThresholdCount: exceeding,
    thresholdMs: input.thresholdMs,
    objective: input.objective,
    sli,
    burnRate,
    p50Ms: histogramPercentile(edges, total, 0.5) * scale,
    p95Ms: histogramPercentile(edges, total, 0.95) * scale,
    p99Ms: histogramPercentile(edges, total, 0.99) * scale,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    source: 'HISTOGRAM',
  };
}

/**
 * Merge per-instance histograms before percentile calculation (do not average pXX).
 * @param {HistogramBuckets[]} histograms
 * @returns {HistogramBuckets}
 */
export function mergeHistograms(histograms) {
  /** @type {Record<string, number>} */
  const counts = {};
  let sum = 0;
  let count = 0;
  let unit = /** @type {'seconds'|'milliseconds'} */ ('seconds');
  for (const h of histograms ?? []) {
    unit = h.unit ?? unit;
    sum += Number(h.sum ?? 0);
    count += Number(h.count ?? 0);
    for (const [le, c] of Object.entries(h.counts ?? {})) {
      counts[le] = (counts[le] ?? 0) + Number(c);
    }
  }
  return { counts, sum, count, unit };
}

/**
 * Detect latency degradation before availability failures (queueing demo helper).
 * @param {{ latencySli: number|null, availabilitySli: number|null, latencyObjective: number, availabilityObjective: number }} input
 */
export function latencyBreachedBeforeAvailability(input) {
  const latencyBreach =
    input.latencySli != null && input.latencySli < input.latencyObjective;
  const availabilityOk =
    input.availabilitySli == null || input.availabilitySli >= input.availabilityObjective;
  return latencyBreach && availabilityOk;
}

/** @param {number[]} sorted @param {number} p */
function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

/** @param {Array<{le:number,count:number}>} edges @param {number} total @param {number} p */
function histogramPercentile(edges, total, p) {
  const target = p * total;
  let prevLe = 0;
  let prevCount = 0;
  for (const edge of edges) {
    if (edge.count >= target) {
      const span = edge.le - prevLe || 1;
      const frac = edge.count === prevCount ? 1 : (target - prevCount) / (edge.count - prevCount);
      return prevLe + span * frac;
    }
    prevLe = edge.le;
    prevCount = edge.count;
  }
  return edges[edges.length - 1]?.le ?? null;
}

/** @param {any} input @param {string} coverage */
function emptyResult(input, coverage) {
  return {
    serviceId: input.serviceId,
    sliType: 'LATENCY',
    coverage,
    eligibleCount: 0,
    withinThresholdCount: 0,
    exceedingThresholdCount: 0,
    thresholdMs: input.thresholdMs,
    objective: input.objective,
    sli: null,
    burnRate: null,
    p50Ms: null,
    p95Ms: null,
    p99Ms: null,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    source: input.histogram ? 'HISTOGRAM' : 'OBSERVATIONS',
  };
}
