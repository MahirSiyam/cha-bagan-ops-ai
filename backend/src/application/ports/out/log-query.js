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
 * @typedef {object} LogQuery
 * @property {(request: LogQueryRequest) => Promise<LogQueryResult>} query
 */

export {};
