/**
 * @typedef {object} CollectorHealthPort
 * @property {() => Promise<{
 *   available: boolean,
 *   latencyMs: number|null,
 *   lastError: string|null,
 *   checkedAt: string,
 * }>} probe
 */

export {};
