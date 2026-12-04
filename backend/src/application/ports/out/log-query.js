/**
 * Output port: query normalized log evidence.
 *
 * @typedef {object} LogQueryRequest
 * @property {string} service
 * @property {string} from
 * @property {string} to
 * @property {string} [query]
 * @property {number} [limit]
 *
 * @typedef {object} LogEntry
 * @property {string} timestamp
 * @property {string} level
 * @property {string} message
 * @property {Record<string, unknown>} [fields]
 *
 * @typedef {object} LogQueryResult
 * @property {LogEntry[]} entries
 *
 * @typedef {object} RequestLogEntry
 * @property {string} timestamp           ISO (Loki time)
 * @property {string} tsNs                Loki nanosecond timestamp
 * @property {string} message             redacted
 * @property {Record<string, unknown>} fields  canonical, allow-listed, redacted
 * @property {Record<string, string>} streamLabels
 *
 * @typedef {object} RequestLogQueryResult
 * @property {RequestLogEntry[]} entries
 * @property {boolean} truncated          page budget exhausted: more lines exist than were read
 * @property {string|null} lastTimestamp  ISO of the newest line read (safe watermark when truncated)
 * @property {number} pages
 * @property {number} malformed           lines that were not valid JSON request records
 * @property {string} query               LogQL used (provenance)
 *
 * @typedef {object} LogQuery
 * @property {(request: LogQueryRequest) => Promise<LogQueryResult>} query
 * @property {(request: { service: string, from: string, to: string }) => Promise<RequestLogQueryResult>} [queryRequests]
 *   live adapters only: bounded, paginated, de-duplicated per-request log records
 * @property {() => Promise<import('./metrics-query.js').SourceHealth>} [health]
 */

export {};
