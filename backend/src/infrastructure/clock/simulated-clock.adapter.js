import { formatBst, toUtcDate, toUtcIso } from '../../domain/value-objects/time.js';

/**
 * Deterministic clock for fixture replay / tests.
 * @param {{ initial?: Date|string|number }} [options]
 * @returns {import('../../application/ports/out/clock.js').Clock & {
 *   formatBst: (value: Date|string|number) => string,
 *   set: (value: Date|string|number) => void,
 *   advanceMs: (ms: number) => void,
 * }}
 */
export function createSimulatedClockAdapter(options = {}) {
  let current = options.initial ? toUtcDate(options.initial) : new Date(0);

  return {
    now() {
      return new Date(current.getTime());
    },
    nowIso() {
      return toUtcIso(current);
    },
    formatBst(value) {
      return formatBst(value);
    },
    set(value) {
      current = toUtcDate(value);
    },
    advanceMs(ms) {
      current = new Date(current.getTime() + ms);
    },
  };
}
