import {
  normalizeMetricEvidence,
} from '../../domain/engines/telemetry-normalizer.js';
import { toUtcIso } from '../../domain/value-objects/time.js';
import { createHttpJsonClient } from '../resilience/http-json.js';

/**
 * Live Prometheus metrics adapter (MetricsQuery port).
 * @param {{
 *   baseUrl: string,
 *   timeoutMs?: number,
 *   retryMax?: number,
 *   http?: { getJson: (url: string) => Promise<any> },
 * }} options
 * @returns {import('../../application/ports/out/metrics-query.js').MetricsQuery}
 */
export function createPrometheusAdapter(options) {
  const http =
    options.http ??
    createHttpJsonClient({
      timeoutMs: options.timeoutMs,
      retryMax: options.retryMax,
    });
  const baseUrl = options.baseUrl.replace(/\/$/, '');

  return {
    async query(request) {
      const metricName = request.metricName ?? 'http_server_request_duration_seconds_count';
      const labelMatchers = Object.entries(request.labels ?? {})
        .map(([k, v]) => `${k}="${v}"`)
        .concat([`service="${request.service}"`])
        .join(',');
      const promql = `${metricName}{${labelMatchers}}`;
      const url =
        `${baseUrl}/api/v1/query_range?query=${encodeURIComponent(promql)}` +
        `&start=${encodeURIComponent(request.from)}` +
        `&end=${encodeURIComponent(request.to)}` +
        `&step=15s`;

      const payload = await http.getJson(url);
      const series = payload?.data?.result ?? [];
      /** @type {import('../../application/ports/out/metrics-query.js').MetricSample[]} */
      const samples = [];
      for (const item of series) {
        const labels = /** @type {Record<string, string>} */ (item.metric ?? {});
        for (const point of item.values ?? []) {
          samples.push({
            timestamp: toUtcIso(Number(point[0]) * 1000),
            value: Number(point[1]),
            labels,
          });
        }
      }

      const normalized = normalizeMetricEvidence({ metricName, samples });
      return {
        metricName: normalized.metricName,
        samples: normalized.samples,
      };
    },
  };
}
