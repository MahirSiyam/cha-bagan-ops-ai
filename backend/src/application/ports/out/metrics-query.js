/**
 * Output port: query normalized metrics evidence (ACL at adapter boundary).
 *
 * @typedef {object} MetricsQueryRequest
 * @property {string} service
 * @property {string} [metricName]
 * @property {string} from
 * @property {string} to
 * @property {Record<string, string>} [labels]
 *
 * @typedef {object} MetricSample
 * @property {string} timestamp
 * @property {number} value
 * @property {Record<string, string>} [labels]
 *
 * @typedef {object} MetricsQueryResult
 * @property {string} metricName
 * @property {MetricSample[]} samples
 *
 * @typedef {object} AggregateQueryRequest
 * @property {string} service
 * @property {string} to                 evaluation instant (ISO)
 * @property {number} windowSeconds      look-back window the counts cover
 * @property {string} [runId]            optional run label filter (when the metric carries one)
 *
 * @typedef {object} SourceHealth
 * @property {'UP'|'DOWN'} status
 * @property {number} latencyMs
 * @property {string|null} error
 *
 * @typedef {object} MetricsQuery
 * @property {(request: MetricsQueryRequest) => Promise<MetricsQueryResult>} query
 * @property {(request: AggregateQueryRequest) => Promise<import('../../../domain/engines/aggregate-telemetry.engine.js').ServiceAggregate>} [queryAggregate]
 *   live adapters only: aggregate request counts per label set (never individual requests)
 * @property {(serviceIds?: string[]) => Promise<string>} [explain] reserved
 * @property {() => Promise<SourceHealth>} [health]
 */

export {};
