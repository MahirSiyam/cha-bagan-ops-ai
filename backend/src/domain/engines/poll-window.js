/**
 * Poll window planning and bucketing (pure).
 *
 * @typedef {object} PollWindowPlan
 * @property {string} from
 * @property {string} to
 * @property {boolean} resumed          true when continuing from a checkpoint
 * @property {number} gapMs             telemetry older than the catch-up cap that was NOT re-read (0 = none)
 */

/**
 * @param {{
 *   nowMs: number,
 *   watermarkMs: number|null,
 *   queryWindowMs: number,
 *   overlapMs: number,
 *   maxCatchUpMs: number,
 * }} input
 * @returns {PollWindowPlan}
 */
export function planPollWindow(input) {
  const toMs = input.nowMs;
  if (input.watermarkMs == null) {
    return {
      from: new Date(toMs - input.queryWindowMs).toISOString(),
      to: new Date(toMs).toISOString(),
      resumed: false,
      gapMs: 0,
    };
  }
  const wanted = input.watermarkMs - input.overlapMs;
  const floor = toMs - input.maxCatchUpMs;
  const fromMs = Math.max(wanted, floor);
  // Never return an empty/inverted window.
  const safeFrom = Math.min(fromMs, toMs - 1000);
  return {
    from: new Date(safeFrom).toISOString(),
    to: new Date(toMs).toISOString(),
    resumed: true,
    gapMs: wanted < floor ? floor - wanted : 0,
  };
}

/**
 * Stable bucket key for idempotent SLI persistence: repeated polls inside the same
 * bucket upsert one row instead of inserting a new one.
 * @param {number} atMs
 * @param {number} bucketMs
 */
export function bucketKeyFor(atMs, bucketMs) {
  const start = Math.floor(atMs / bucketMs) * bucketMs;
  return `b${bucketMs}:${new Date(start).toISOString()}`;
}

/**
 * Burn-tier windows (seconds) that the real telemetry coverage can support.
 * @param {Array<{ longSeconds: number, shortSeconds: number }>} tiers
 * @param {number} coverageSeconds
 * @returns {number[]}
 */
export function supportedBurnWindows(tiers, coverageSeconds) {
  const windows = new Set();
  for (const t of tiers) {
    if (coverageSeconds >= t.longSeconds && coverageSeconds >= t.shortSeconds) {
      windows.add(t.longSeconds);
      windows.add(t.shortSeconds);
    }
  }
  return [...windows].sort((a, b) => a - b);
}
