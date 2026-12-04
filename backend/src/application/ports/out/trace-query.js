/**
 * Output port: query normalized distributed-trace evidence.
 *
 * @typedef {object} TraceQueryRequest
 * @property {string} [traceId]
 * @property {string} [service]
 * @property {string} from
 * @property {string} to
 * @property {number} [limit]
 *
 * @typedef {object} SpanSummary
 * @property {string} spanId
 * @property {string} [parentSpanId]
 * @property {string} name
 * @property {string} service
 * @property {string} startTime
 * @property {number} durationMs
 * @property {string} [status]
 *
 * @typedef {object} TraceQueryResult
 * @property {string} [traceId]
 * @property {SpanSummary[]} spans
 *
 * @typedef {object} TraceQuery
 * @property {(request: TraceQueryRequest) => Promise<TraceQueryResult>} query
 */

export {};
