/** Bangladesh Standard Time offset from UTC (no DST). */
export const BST_OFFSET_MS = 6 * 60 * 60 * 1000;

/**
 * @param {Date|string|number} value
 * @returns {Date}
 */
export function toUtcDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid timestamp: ${String(value)}`);
  }
  return date;
}

/**
 * Store/canonical ISO timestamp in UTC.
 * @param {Date|string|number} value
 * @returns {string}
 */
export function toUtcIso(value) {
  return toUtcDate(value).toISOString();
}

/**
 * Display helper: format a UTC instant in Asia/Dhaka (BST, UTC+6).
 * @param {Date|string|number} value
 * @returns {string}
 */
export function formatBst(value) {
  const utc = toUtcDate(value);
  const bst = new Date(utc.getTime() + BST_OFFSET_MS);
  const iso = bst.toISOString().replace('Z', '');
  return `${iso}+06:00`;
}

/**
 * Reconstruct absolute UTC time from a window start and relative offset.
 * @param {Date|string} windowStart
 * @param {number} offsetMs
 * @returns {string}
 */
export function fromWindowOffset(windowStart, offsetMs) {
  const base = toUtcDate(windowStart).getTime();
  if (!Number.isFinite(offsetMs)) {
    throw new Error(`Invalid offset_ms: ${String(offsetMs)}`);
  }
  return new Date(base + offsetMs).toISOString();
}
