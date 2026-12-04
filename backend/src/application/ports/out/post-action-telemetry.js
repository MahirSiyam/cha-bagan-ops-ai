/**
 * Output port: retrieve fresh post-remediation telemetry for verification.
 * Adapters must not declare recovery from scenario IDs or command success alone.
 *
 * @typedef {object} PostActionTelemetryQuery
 * @property {string} runId
 * @property {string} serviceId
 * @property {string} [causalServiceId]
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {string|null} [executionId]
 * @property {object|null} [simulatedConfigHint]
 *
 * @typedef {object} PostActionTelemetryResult
 * @property {boolean} available
 * @property {boolean} stale
 * @property {Array<object>} observations
 * @property {object|null} simulatedConfigSnapshot
 * @property {string} source
 * @property {string} [staleReason]
 *
 * @typedef {object} PostActionTelemetry
 * @property {(query: PostActionTelemetryQuery) => Promise<PostActionTelemetryResult>} query
 */

export {};
