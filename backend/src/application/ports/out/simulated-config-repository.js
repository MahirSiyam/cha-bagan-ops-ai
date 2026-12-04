/**
 * Simulated configuration state (ops.simulated_config_state) — MVP cluster stand-in.
 *
 * @typedef {object} SimulatedConfigRow
 * @property {string} runId
 * @property {string} objectId
 * @property {string} fieldPath
 * @property {unknown} value
 * @property {number} version
 * @property {string} updatedAt
 *
 * @typedef {object} SimulatedConfigRepository
 * @property {(runId: string, objectId: string, fieldPath: string) => Promise<SimulatedConfigRow|null>} find
 * @property {(row: { runId: string, objectId: string, fieldPath: string, value: unknown, expectedVersion?: number|null, updatedAt?: string }) => Promise<SimulatedConfigRow>} upsert
 * @property {(runId: string, objectId?: string) => Promise<SimulatedConfigRow[]>} listByRun
 */

export {};
