/**
 * Output port: injectable clock for deterministic tests and domain time.
 * Canonical timestamps are UTC; BST formatting is display-only.
 *
 * @typedef {object} Clock
 * @property {() => Date} now
 * @property {() => string} nowIso
 * @property {(value: Date|string|number) => string} [formatBst]
 */

export {};
