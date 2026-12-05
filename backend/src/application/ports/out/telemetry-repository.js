/**
 * Request observation telemetry persistence (ops.request_observations).
 *
 * @typedef {object} RequestObservation
 * @property {string} id
 * @property {string} runId
 * @property {string} observationKey
 * @property {string|null} requestKey
 * @property {string} observedAt
 * @property {string} serviceId
 * @property {string} route
 * @property {string} outcome
 * @property {number|null} statusCode
 * @property {number} attemptNumber
 * @property {boolean} isCanary
 * @property {boolean} meshRejected
 * @property {boolean} onEdgePath
 * @property {number|null} latencyMs
 * @property {string|null} traceId
 * @property {Record<string, unknown>} raw
 *
 * @typedef {object} TelemetryRepository
 * @property {(observation: Omit<RequestObservation, 'id'> & { id?: string }) => Promise<RequestObservation>} appendObservation
 * @property {(observations: Array<Omit<RequestObservation, 'id'>>) => Promise<{ inserted: number, duplicates: number }>} [appendObservations]
 *   optional bulk append; rows whose (runId, observationKey) already exist count as duplicates
 * @property {(runId: string, observationKey: string) => Promise<RequestObservation|null>} findByKey
 * @property {(runId: string, filter?: { serviceId?: string, from?: string, to?: string, limit?: number }) => Promise<RequestObservation[]>} listByRun
 */

export {};
