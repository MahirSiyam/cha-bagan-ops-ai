import {
  normalizeMetricEvidence,
} from '../../domain/engines/telemetry-normalizer.js';
import {
  onEdgeFromTrafficSource,
  parseTelemetryBoolean,
} from '../../domain/engines/http-status-classification.js';
import { toUtcIso } from '../../domain/value-objects/time.js';
import { createHttpJsonClient } from '../resilience/http-json.js';

/**
 * Metric / label names of the monitored fleet's request telemetry. These are the contract
 * the monitored services must emit (see docs/telemetry-architecture.md); every name is
 * configurable so the adapter never hard-wires an assumed schema.
 *
 * @typedef {object} PrometheusSchema
 * @property {string} requestsMetric   counter, e.g. http_requests_total
 * @property {string} durationMetric   histogram base name, e.g. http_request_duration_seconds
 * @property {{
 *   service: string, status: string, route: string, pod: string, version: string,
 *   canary: string, meshRejected: string, trafficSource: string, attempt: string, run: string|null
 * }} labels
 */

/** @type {PrometheusSchema} */
export const DEFAULT_PROMETHEUS_SCHEMA = Object.freeze({
  requestsMetric: 'http_requests_total',
  durationMetric: 'http_request_duration_seconds',
  labels: Object.freeze({
    service: 'service',
    status: 'status_code',
    route: 'route',
    pod: 'pod',
    version: 'version',
    canary: 'canary',
    meshRejected: 'mesh_rejected',
    trafficSource: 'traffic_source',
    attempt: 'attempt',
    run: null,
  }),
});

const IDENT = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;

/** @param {string} value */
function escapeLabelValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

/**
 * @param {string} name
 */
function assertIdent(name) {
  if (!IDENT.test(name)) {
    throw new Error(`Invalid Prometheus identifier in configuration: ${name}`);
  }
  return name;
}

/**
 * @param {string|undefined} value
 * @returns {number|null}
 */
function parseStatusLabel(value) {
  if (value == null || value === '') return null;
  if (/^[1-5][0-9]{2}$/.test(value)) return Number(value);
  const cls = /^([1-5])xx$/i.exec(value);
  return cls ? Number(cls[1]) * 100 : null;
}

/** @param {unknown} sample  Prometheus [ts, "value"] */
function sampleNumber(sample) {
  const raw = Array.isArray(sample) ? sample[1] : null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null; // "NaN" / "+Inf" -> null
}

/**
 * Live Prometheus metrics adapter (MetricsQuery port).
 * @param {{
 *   baseUrl: string,
 *   timeoutMs?: number,
 *   retryMax?: number,
 *   http?: { getJson: (url: string) => Promise<any> },
 *   schema?: Partial<PrometheusSchema> & { labels?: Partial<PrometheusSchema['labels']> },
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
  const schema = {
    ...DEFAULT_PROMETHEUS_SCHEMA,
    ...(options.schema ?? {}),
    labels: { ...DEFAULT_PROMETHEUS_SCHEMA.labels, ...(options.schema?.labels ?? {}) },
  };
  assertIdent(schema.requestsMetric);
  assertIdent(schema.durationMetric);
  for (const value of Object.values(schema.labels)) {
    if (value) assertIdent(value);
  }
  const L = schema.labels;

  /**
   * @param {string} service
   * @param {string|undefined} runId
   */
  const selector = (metric, service, runId) => {
    const matchers = [`${L.service}="${escapeLabelValue(service)}"`];
    if (L.run && runId) matchers.push(`${L.run}="${escapeLabelValue(runId)}"`);
    return `${metric}{${matchers.join(',')}}`;
  };

  /**
   * @param {string} promql
   * @param {string} to
   */
  const instant = async (promql, to) => {
    const evalSeconds = new Date(to).getTime() / 1000;
    const timeoutSeconds = Math.max(1, Math.round((options.timeoutMs ?? 3000) / 1000));
    const url =
      `${baseUrl}/api/v1/query?query=${encodeURIComponent(promql)}` +
      `&time=${encodeURIComponent(String(evalSeconds))}` +
      `&timeout=${timeoutSeconds}s`;
    const payload = await http.getJson(url);
    if (payload?.status !== 'success') {
      throw new Error(`Prometheus query failed: ${payload?.error ?? 'unknown error'}`);
    }
    return /** @type {Array<{ metric: Record<string,string>, value: [number, string] }>} */ (
      payload?.data?.result ?? []
    );
  };

  return {
    async query(request) {
      const metricName = request.metricName ?? schema.requestsMetric;
      const labelMatchers = Object.entries(request.labels ?? {})
        .map(([k, v]) => `${k}="${escapeLabelValue(v)}"`)
        .concat([`${L.service}="${escapeLabelValue(request.service)}"`])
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

    async queryAggregate(request) {
      const w = `${Math.max(1, Math.round(request.windowSeconds))}s`;
      const reqSel = selector(schema.requestsMetric, request.service, request.runId);
      const durSel = selector(`${schema.durationMetric}_bucket`, request.service, request.runId);
      const groupBy = [L.status, L.route, L.pod, L.version, L.canary, L.meshRejected, L.trafficSource, L.attempt]
        .filter(Boolean)
        .join(',');

      const queries = {
        requests: `sum by (${groupBy}) (increase(${reqSel}[${w}]))`,
        latencyP95: `histogram_quantile(0.95, sum by (le) (rate(${durSel}[${w}])))`,
        latencyP99: `histogram_quantile(0.99, sum by (le) (rate(${durSel}[${w}])))`,
        lastSample: `max(timestamp(${reqSel}))`,
        counterResets: `sum(resets(${reqSel}[${w}]))`,
      };

      // The request counts are essential; everything else degrades gracefully.
      const requestResult = await instant(queries.requests, request.to);
      const [p95, p99, last, resets] = await Promise.allSettled([
        instant(queries.latencyP95, request.to),
        instant(queries.latencyP99, request.to),
        instant(queries.lastSample, request.to),
        instant(queries.counterResets, request.to),
      ]);
      const first = (settled) =>
        settled.status === 'fulfilled' && settled.value[0] ? sampleNumber(settled.value[0].value) : null;

      const lastSampleSeconds = first(last);
      /** @type {import('../../domain/engines/aggregate-telemetry.engine.js').AggregateSeries[]} */
      const series = requestResult.map((item) => {
        const m = item.metric ?? {};
        const trafficSource = m[L.trafficSource];
        const attempt = m[L.attempt] == null ? null : Number(m[L.attempt]);
        return {
          status: parseStatusLabel(m[L.status]),
          route: m[L.route] ?? null,
          pod: m[L.pod] ?? null,
          version: m[L.version] ?? null,
          canary: m[L.canary] == null ? null : parseTelemetryBoolean(m[L.canary]),
          meshRejected: m[L.meshRejected] == null ? null : parseTelemetryBoolean(m[L.meshRejected]),
          onEdgePath: onEdgeFromTrafficSource(trafficSource),
          attempt: Number.isInteger(attempt) ? attempt : null,
          requests: Math.max(0, sampleNumber(item.value) ?? 0),
        };
      });

      return {
        service: request.service,
        from: new Date(new Date(request.to).getTime() - request.windowSeconds * 1000).toISOString(),
        to: new Date(request.to).toISOString(),
        windowSeconds: request.windowSeconds,
        series,
        latency: { p95Seconds: first(p95), p99Seconds: first(p99) },
        lastSampleAt: lastSampleSeconds == null ? null : new Date(lastSampleSeconds * 1000).toISOString(),
        counterResets: first(resets) ?? 0,
        queries,
      };
    },

    async health() {
      const started = Date.now();
      try {
        const payload = await http.getJson(`${baseUrl}/api/v1/status/buildinfo`);
        if (payload?.status !== 'success') throw new Error('unexpected Prometheus response');
        return { status: 'UP', latencyMs: Date.now() - started, error: null };
      } catch (error) {
        return {
          status: 'DOWN',
          latencyMs: Date.now() - started,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}
