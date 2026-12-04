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
 * @typedef {object} MetricsQuery
 * @property {(request: MetricsQueryRequest) => Promise<MetricsQueryResult>} query
 */

export {};
