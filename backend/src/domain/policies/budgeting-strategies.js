import { DomainError } from '../errors/domain-error.js';

/**
 * Occurrences and Timeslices budgeting strategies (R8) — Strategy pattern.
 * Unobserved / empty / low-traffic slices are never classified as good by default.
 */

/**
 * Occurrences: request-weighted good/total eligible requests.
 * @param {{ goodEligible: number, totalEligible: number }} input
 */
export function evaluateOccurrences(input) {
  const good = Number(input.goodEligible ?? 0);
  const total = Number(input.totalEligible ?? 0);
  if (total < 0 || good < 0 || good > total) {
    throw new DomainError('invalid occurrences counts', { code: 'INVALID_BUDGETING_INPUT' });
  }
  return {
    strategy: 'OCCURRENCES',
    good,
    total,
    sli: total === 0 ? null : good / total,
    empty: total === 0,
  };
}

/**
 * @typedef {object} TimeSlice
 * @property {string} start
 * @property {string} end
 * @property {boolean} observed
 * @property {boolean} [lowTraffic]
 * @property {boolean} [missingTelemetry]
 * @property {boolean} [meetsCondition]  — slice-level reliability condition (separate from SLO objective)
 * @property {number} [eligibleCount]
 */

/**
 * Timeslices: good valid slices / total valid slices.
 * Slice condition is separate from the overall SLO objective.
 *
 * @param {{
 *   slices: TimeSlice[],
 *   sliceDurationSeconds: number,
 *   treatLowTrafficAsInvalid?: boolean,
 * }} input
 */
export function evaluateTimeslices(input) {
  const slices = input.slices ?? [];
  const treatLowTrafficAsInvalid = input.treatLowTrafficAsInvalid !== false;

  let good = 0;
  let valid = 0;
  let empty = 0;
  let missing = 0;
  let lowTraffic = 0;

  for (const slice of slices) {
    if (!slice.observed || slice.missingTelemetry) {
      missing += 1;
      continue; // never good by default
    }
    if (slice.lowTraffic && treatLowTrafficAsInvalid) {
      lowTraffic += 1;
      continue; // invalid — not good
    }
    valid += 1;
    if (slice.meetsCondition === true) good += 1;
    if ((slice.eligibleCount ?? 0) === 0) empty += 1;
  }

  return {
    strategy: 'TIMESLICES',
    sliceDurationSeconds: input.sliceDurationSeconds,
    goodSlices: good,
    validSlices: valid,
    totalSlices: slices.length,
    missingOrUnobservedSlices: missing,
    lowTrafficSlices: lowTraffic,
    emptyObservedSlices: empty,
    sli: valid === 0 ? null : good / valid,
  };
}

/**
 * Build equal-duration slice boundaries over a window.
 * @param {string} windowStart
 * @param {string} windowEnd
 * @param {number} sliceDurationSeconds
 */
export function buildTimeSlices(windowStart, windowEnd, sliceDurationSeconds) {
  if (!(sliceDurationSeconds > 0)) {
    throw new DomainError('sliceDurationSeconds must be > 0', {
      code: 'INVALID_BUDGETING_INPUT',
    });
  }
  const start = Date.parse(windowStart);
  const end = Date.parse(windowEnd);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
    throw new DomainError('invalid timeslice window', { code: 'INVALID_BUDGETING_INPUT' });
  }
  const step = sliceDurationSeconds * 1000;
  /** @type {Array<{ start: string, end: string }>} */
  const slices = [];
  for (let t = start; t < end; t += step) {
    const sliceEnd = Math.min(end, t + step);
    slices.push({
      start: new Date(t).toISOString(),
      end: new Date(sliceEnd).toISOString(),
    });
  }
  return slices;
}

/**
 * Compare Occurrences vs Timeslices on the same workload (demo helper).
 * @param {{ occurrencesSli: number|null, timeslicesSli: number|null }} input
 */
export function explainStrategyDivergence(input) {
  if (input.occurrencesSli == null || input.timeslicesSli == null) {
    return {
      diverges: false,
      explanation: 'One or both strategies lack sufficient data',
    };
  }
  const diverges = Math.abs(input.occurrencesSli - input.timeslicesSli) > 1e-9;
  return {
    diverges,
    explanation: diverges
      ? 'Occurrences weights every eligible request equally; Timeslices weight equal-duration windows equally, so a burst of failures in one busy slice can diverge from request-weighted SLI'
      : 'Both strategies agree on this workload',
  };
}
