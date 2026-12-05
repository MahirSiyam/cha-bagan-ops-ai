import { DomainError } from '../errors/domain-error.js';

/**
 * Pure counter-delta engine (R8).
 * Computes non-negative increments between ordered samples of a monotonic counter,
 * detecting possible resets without inventing unobserved events.
 *
 * @typedef {object} CounterSample
 * @property {string} seriesKey  — metric identity including labels / instance
 * @property {string} timestamp  — ISO UTC
 * @property {number} value      — counter reading (>= 0)
 *
 * @typedef {object} CounterDelta
 * @property {string} seriesKey
 * @property {string} fromTimestamp
 * @property {string} toTimestamp
 * @property {number} previousValue
 * @property {number} currentValue
 * @property {number} delta
 * @property {boolean} possibleReset
 * @property {boolean} duplicate
 * @property {boolean} outOfOrder
 * @property {'NORMAL'|'RESET'|'DUPLICATE'|'OUT_OF_ORDER'|'AMBIGUOUS'} semantics
 * @property {string|null} uncertaintyNote
 */

/**
 * @param {CounterSample[]} samples
 * @returns {{ deltas: CounterDelta[], totalsBySeries: Record<string, number>, resetCount: number, ambiguousCount: number }}
 */
export function calculateCounterDeltas(samples) {
  if (!Array.isArray(samples)) {
    throw new DomainError('samples must be an array', { code: 'INVALID_COUNTER_INPUT' });
  }

  /** @type {Map<string, CounterSample[]>} */
  const bySeries = new Map();
  for (const sample of samples) {
    if (!sample?.seriesKey) {
      throw new DomainError('seriesKey is required', { code: 'INVALID_COUNTER_INPUT' });
    }
    const value = Number(sample.value);
    if (!Number.isFinite(value) || value < 0) {
      throw new DomainError(`invalid counter value for ${sample.seriesKey}`, {
        code: 'INVALID_COUNTER_INPUT',
      });
    }
    const ts = Date.parse(sample.timestamp);
    if (Number.isNaN(ts)) {
      throw new DomainError(`invalid timestamp for ${sample.seriesKey}`, {
        code: 'INVALID_COUNTER_INPUT',
      });
    }
    const list = bySeries.get(sample.seriesKey) ?? [];
    list.push({ seriesKey: sample.seriesKey, timestamp: sample.timestamp, value });
    bySeries.set(sample.seriesKey, list);
  }

  /** @type {CounterDelta[]} */
  const deltas = [];
  /** @type {Record<string, number>} */
  const totalsBySeries = {};
  let resetCount = 0;
  let ambiguousCount = 0;

  for (const [seriesKey, list] of bySeries) {
    // Detect arrival-order anomalies before sorting into timestamp order for deltas.
    for (let i = 1; i < list.length; i += 1) {
      const prevMs = Date.parse(list[i - 1].timestamp);
      const currMs = Date.parse(list[i].timestamp);
      if (currMs < prevMs) {
        ambiguousCount += 1;
        deltas.push({
          seriesKey,
          fromTimestamp: list[i - 1].timestamp,
          toTimestamp: list[i].timestamp,
          previousValue: list[i - 1].value,
          currentValue: list[i].value,
          delta: 0,
          possibleReset: false,
          duplicate: false,
          outOfOrder: true,
          semantics: 'OUT_OF_ORDER',
          uncertaintyNote:
            'Sample arrived out of timestamp order; ignored for delta until series is sorted',
        });
      }
    }

    list.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    let total = 0;
    for (let i = 1; i < list.length; i += 1) {
      const prev = list[i - 1];
      const curr = list[i];
      const prevMs = Date.parse(prev.timestamp);
      const currMs = Date.parse(curr.timestamp);

      if (currMs === prevMs && curr.value === prev.value) {
        deltas.push({
          seriesKey,
          fromTimestamp: prev.timestamp,
          toTimestamp: curr.timestamp,
          previousValue: prev.value,
          currentValue: curr.value,
          delta: 0,
          possibleReset: false,
          duplicate: true,
          outOfOrder: false,
          semantics: 'DUPLICATE',
          uncertaintyNote: null,
        });
        continue;
      }

      if (curr.value >= prev.value) {
        const delta = curr.value - prev.value;
        total += delta;
        deltas.push({
          seriesKey,
          fromTimestamp: prev.timestamp,
          toTimestamp: curr.timestamp,
          previousValue: prev.value,
          currentValue: curr.value,
          delta,
          possibleReset: false,
          duplicate: false,
          outOfOrder: false,
          semantics: 'NORMAL',
          uncertaintyNote: null,
        });
        continue;
      }

      // Possible reset: use post-reset value as the observed increment only.
      // Unobserved events around the reset remain uncertain — never invent them.
      resetCount += 1;
      ambiguousCount += 1;
      const delta = curr.value; // post-reset reading
      total += delta;
      deltas.push({
        seriesKey,
        fromTimestamp: prev.timestamp,
        toTimestamp: curr.timestamp,
        previousValue: prev.value,
        currentValue: curr.value,
        delta,
        possibleReset: true,
        duplicate: false,
        outOfOrder: false,
        semantics: 'RESET',
        uncertaintyNote:
          'Counter decreased; treated as possible reset. Unobserved pre-reset events are not invented.',
      });
    }
    totalsBySeries[seriesKey] = total;
  }

  return { deltas, totalsBySeries, resetCount, ambiguousCount };
}

/**
 * Build one-minute bucket keys (UTC) covering [fromIso, toIso).
 * A complete 72h interval contains 4320 buckets.
 * @param {string} fromIso
 * @param {string} toIso
 * @returns {string[]} ISO minute starts
 */
export function enumerateMinuteBuckets(fromIso, toIso) {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (Number.isNaN(from) || Number.isNaN(to) || to <= from) {
    throw new DomainError('invalid bucket window', { code: 'INVALID_COUNTER_INPUT' });
  }
  const start = Math.floor(from / 60_000) * 60_000;
  /** @type {string[]} */
  const buckets = [];
  for (let t = start; t < to; t += 60_000) {
    buckets.push(new Date(t).toISOString());
  }
  return buckets;
}

export const COMPLETE_72H_MINUTE_BUCKETS = 4320;
