/**
 * Output port: durable state for the autonomous telemetry poll worker.
 *
 * @typedef {'PROMETHEUS'|'LOKI'} TelemetrySource
 *
 * @typedef {object} PollCheckpoint
 * @property {string} runId
 * @property {string} serviceId
 * @property {TelemetrySource} source
 * @property {string} watermark          telemetry up to this instant has been processed
 * @property {string|null} firstSampleAt real coverage start (first time the source returned data)
 * @property {string} lastSuccessAt
 *
 * @typedef {'RUNNING'|'SUCCEEDED'|'DEGRADED'|'INSUFFICIENT_EVIDENCE'|'FAILED'|'SKIPPED_LOCKED'|'SKIPPED_NO_SLO'|'SKIPPED_FIXTURE_MODE'} PollExecutionStatus
 *
 * @typedef {object} PollExecution
 * @property {string} id
 * @property {string} runId
 * @property {string} serviceId
 * @property {string} workerId
 * @property {string} startedAt
 * @property {string|null} finishedAt
 * @property {string|null} windowStart
 * @property {string|null} windowEnd
 * @property {PollExecutionStatus} status
 * @property {number} metricSeries
 * @property {number} logEntries
 * @property {number} observationsStored
 * @property {number} observationsDuplicate
 * @property {number} observationsInsufficient
 * @property {Record<string, unknown>} detection
 * @property {string[]} warnings
 * @property {string|null} error
 *
 * @typedef {object} SourceHealthRecord
 * @property {TelemetrySource} source
 * @property {'UP'|'DEGRADED'|'DOWN'|'UNKNOWN'} status
 * @property {string} lastCheckedAt
 * @property {string|null} lastSuccessAt
 * @property {string|null} lastError
 * @property {number} consecutiveFailures
 * @property {number|null} latencyMs
 *
 * @typedef {object} TelemetryPollStateRepository
 * @property {(runId: string, serviceId: string, source: TelemetrySource) => Promise<PollCheckpoint|null>} getCheckpoint
 * @property {(checkpoint: { runId: string, serviceId: string, source: TelemetrySource, watermark: string, firstSampleAt?: string|null }) => Promise<PollCheckpoint>} saveCheckpoint
 *   monotonic: the watermark never moves backwards; first_sample_at is set once
 * @property {(execution: Omit<PollExecution, 'id'|'finishedAt'>) => Promise<PollExecution>} startExecution
 * @property {(runId: string, serviceId: string, reason: string) => Promise<number>} failOrphanedExecutions
 *   called while holding the lease: any RUNNING execution left by a crashed worker is closed as FAILED
 * @property {(id: string, patch: Partial<Omit<PollExecution, 'id'|'runId'|'serviceId'|'workerId'|'startedAt'>>) => Promise<PollExecution>} finishExecution
 * @property {(filter?: { runId?: string, serviceId?: string, limit?: number }) => Promise<PollExecution[]>} listExecutions
 * @property {(record: { source: TelemetrySource, ok: boolean, latencyMs?: number|null, error?: string|null, at: string }) => Promise<SourceHealthRecord>} recordSourceHealth
 * @property {() => Promise<SourceHealthRecord[]>} listSourceHealth
 * @property {(lease: { key: string, holder: string, ttlMs: number, now: string }) => Promise<boolean>} tryAcquireLease
 *   true only when this holder now owns the lease (free, expired, or already ours)
 * @property {(lease: { key: string, holder: string }) => Promise<void>} releaseLease
 */

export {};
