/**
 * @typedef {'HEALTHY'|'DEGRADED'|'UNAVAILABLE'|'RECOVERING'} TelemetrySourceStatus
 * @typedef {'NORMAL'|'DEGRADED'|'RECOVERING'} PlatformCollectionState
 *
 * @typedef {object} TelemetrySourceProbe
 * @property {string} id
 * @property {'COLLECTOR'|'PROMETHEUS'|'LOKI'|'TEMPO'} kind
 * @property {TelemetrySourceStatus} status
 * @property {string|null} lastSuccessAt
 * @property {string|null} lastCheckedAt
 * @property {string|null} lastError
 * @property {number|null} lagMs
 * @property {number|null} latencyMs
 *
 * @typedef {object} TelemetryHealthSnapshot
 * @property {string} capturedAt
 * @property {PlatformCollectionState} platformState
 * @property {TelemetrySourceProbe[]} sources
 * @property {Record<string, unknown>} freshness
 * @property {number|null} lagMs
 * @property {boolean} attributionAllowed
 * @property {string|null} recoveringSince
 * @property {string[]} reasons
 * @property {Record<string, unknown>} details
 *
 * @typedef {object} TelemetryHealthRepository
 * @property {(snapshot: TelemetryHealthSnapshot) => Promise<TelemetryHealthSnapshot & { id: string }>} saveSnapshot
 * @property {(limit?: number) => Promise<Array<TelemetryHealthSnapshot & { id: string }>>} listSnapshots
 * @property {() => Promise<(TelemetryHealthSnapshot & { id: string })|null>} latestSnapshot
 * @property {(event: {
 *   id?: string,
 *   runId?: string|null,
 *   occurredAt: string,
 *   code: string,
 *   severity: 'INFO'|'WARN'|'ERROR',
 *   serviceId?: string|null,
 *   message: string,
 *   details?: Record<string, unknown>,
 * }) => Promise<object>} appendQualityEvent
 * @property {(filter?: { limit?: number, code?: string, runId?: string }) => Promise<object[]>} listQualityEvents
 * @property {(gap: {
 *   id?: string,
 *   runId?: string|null,
 *   source: string,
 *   serviceId?: string|null,
 *   gapStart: string,
 *   gapEnd: string,
 *   reason: string,
 *   permanent?: boolean,
 * }) => Promise<object>} recordGap
 * @property {(filter?: { limit?: number, runId?: string, source?: string }) => Promise<object[]>} listGaps
 * @property {(row: {
 *   id?: string,
 *   runId?: string|null,
 *   startedAt: string,
 *   finishedAt?: string|null,
 *   platformState: PlatformCollectionState,
 *   collectorStatus: TelemetrySourceStatus,
 *   prometheusStatus: TelemetrySourceStatus,
 *   lokiStatus: TelemetrySourceStatus,
 *   tempoStatus: TelemetrySourceStatus,
 *   reasons?: unknown[],
 *   duplicatesSuppressed?: number,
 *   rejectedObservations?: number,
 *   notes?: string|null,
 * }) => Promise<object>} saveCollectionRun
 * @property {(limit?: number) => Promise<object[]>} listCollectionRuns
 * @property {(key: { runId: string, source: string, serviceId?: string }, watermark: string, sampleAt?: string|null) => Promise<void>} upsertCheckpoint
 * @property {(key: { runId: string, source: string, serviceId?: string }) => Promise<{ watermark: string, firstSampleAt: string|null }|null>} getCheckpoint
 */

export {};
