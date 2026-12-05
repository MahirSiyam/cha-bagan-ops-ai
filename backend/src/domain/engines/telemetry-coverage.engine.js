import { DomainError } from '../errors/domain-error.js';
import { enumerateMinuteBuckets } from './counter-delta.engine.js';

/**
 * Telemetry coverage evaluator (R8).
 * Missing telemetry is never treated as zero requests or perfect availability.
 *
 * @typedef {'VALID'|'PARTIAL'|'NO_DATA'|'LOW_TRAFFIC'|'INVALID_DATA'} EvaluationStatus
 *
 * @typedef {object} CoveragePolicy
 * @property {number} [minCoveragePercent] default 80
 * @property {number} [freshnessMs] default 120000
 * @property {number} [minEligibleRequests] default 20 — used only for LOW_TRAFFIC labelling here
 */

/**
 * @param {{
 *   windowStart: string,
 *   windowEnd: string,
 *   sampleTimestamps: string[],
 *   lastValidObservation?: string|null,
 *   nowIso: string,
 *   eligibleCount?: number,
 *   policy?: CoveragePolicy,
 * }} input
 */
export function assessTelemetryCoverage(input) {
  if (!input?.windowStart || !input?.windowEnd || !input?.nowIso) {
    throw new DomainError('coverage window and nowIso are required', {
      code: 'INVALID_COVERAGE_INPUT',
    });
  }

  const policy = {
    minCoveragePercent: input.policy?.minCoveragePercent ?? 80,
    freshnessMs: input.policy?.freshnessMs ?? 120_000,
    minEligibleRequests: input.policy?.minEligibleRequests ?? 20,
  };

  const expectedBuckets = enumerateMinuteBuckets(input.windowStart, input.windowEnd);
  const expectedSampleCount = expectedBuckets.length;

  /** @type {Set<string>} */
  const received = new Set();
  for (const ts of input.sampleTimestamps ?? []) {
    const ms = Date.parse(ts);
    if (Number.isNaN(ms)) continue;
    const bucket = new Date(Math.floor(ms / 60_000) * 60_000).toISOString();
    if (expectedBuckets.includes(bucket) || (ms >= Date.parse(input.windowStart) && ms < Date.parse(input.windowEnd))) {
      received.add(bucket);
    }
  }

  const receivedSampleCount = received.size;
  const missingSampleCount = Math.max(0, expectedSampleCount - receivedSampleCount);
  const coveragePercent =
    expectedSampleCount === 0 ? 0 : (receivedSampleCount / expectedSampleCount) * 100;

  /** @type {{ start: string, end: string }[]} */
  const gaps = [];
  let gapStart = null;
  for (const bucket of expectedBuckets) {
    if (!received.has(bucket)) {
      if (!gapStart) gapStart = bucket;
    } else if (gapStart) {
      gaps.push({ start: gapStart, end: bucket });
      gapStart = null;
    }
  }
  if (gapStart) {
    gaps.push({ start: gapStart, end: input.windowEnd });
  }

  const lastValidObservation = input.lastValidObservation ?? findLast(input.sampleTimestamps);
  const nowMs = Date.parse(input.nowIso);
  const lastMs = lastValidObservation ? Date.parse(lastValidObservation) : NaN;
  const fresh =
    lastValidObservation != null &&
    !Number.isNaN(lastMs) &&
    nowMs - lastMs <= policy.freshnessMs;

  /** @type {EvaluationStatus} */
  let status = 'VALID';
  /** @type {string[]} */
  const reasons = [];

  if (receivedSampleCount === 0) {
    status = 'NO_DATA';
    reasons.push('NO_SAMPLES_IN_WINDOW');
  } else if (coveragePercent < policy.minCoveragePercent) {
    status = 'PARTIAL';
    reasons.push('BELOW_MIN_COVERAGE');
  }

  if (!fresh && receivedSampleCount > 0) {
    reasons.push('STALE_LAST_OBSERVATION');
    if (status === 'VALID') status = 'PARTIAL';
  }

  if (
    status !== 'NO_DATA' &&
    input.eligibleCount != null &&
    input.eligibleCount < policy.minEligibleRequests
  ) {
    // Coverage may still be VALID/PARTIAL; low traffic is an orthogonal label applied by policy.
    reasons.push('BELOW_MIN_ELIGIBLE_REQUESTS');
  }

  return {
    expectedSampleCount,
    receivedSampleCount,
    missingSampleCount,
    coveragePercent,
    lastValidObservation,
    gaps,
    fresh,
    status,
    reasons,
    policy,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
  };
}

/**
 * Whether a no-data alert should fire / clear.
 * @param {{ previousStatus?: string|null, currentStatus: string, recoveryRequiresFreshValid?: boolean, fresh?: boolean }} input
 */
export function evaluateNoDataAlert(input) {
  const recoveryRequiresFreshValid = input.recoveryRequiresFreshValid !== false;
  const fire = input.currentStatus === 'NO_DATA';
  const clear =
    input.previousStatus === 'NO_DATA' &&
    input.currentStatus !== 'NO_DATA' &&
    (!recoveryRequiresFreshValid || input.fresh === true);
  return {
    fire,
    clear,
    holdPreviousValid: fire,
  };
}

/** @param {string[]|undefined} timestamps */
function findLast(timestamps) {
  if (!timestamps?.length) return null;
  let best = null;
  let bestMs = -Infinity;
  for (const ts of timestamps) {
    const ms = Date.parse(ts);
    if (!Number.isNaN(ms) && ms >= bestMs) {
      bestMs = ms;
      best = ts;
    }
  }
  return best;
}
