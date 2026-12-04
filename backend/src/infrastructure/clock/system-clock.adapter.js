import { formatBst, toUtcIso } from '../../domain/value-objects/time.js';

/**
 * Live wall clock. Timestamps are UTC; BST is display-only.
 * @returns {import('../../application/ports/out/clock.js').Clock & { formatBst: (value: Date|string|number) => string }}
 */
export function createSystemClockAdapter() {
  return {
    now() {
      return new Date();
    },
    nowIso() {
      return toUtcIso(new Date());
    },
    formatBst(value) {
      return formatBst(value);
    },
  };
}
