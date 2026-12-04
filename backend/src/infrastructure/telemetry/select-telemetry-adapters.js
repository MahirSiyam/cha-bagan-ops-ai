import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPrometheusAdapter } from './prometheus.adapter.js';
import { createLokiAdapter } from './loki.adapter.js';
import { createTempoAdapter } from './tempo.adapter.js';
import { createFixtureMetricsAdapter } from './fixture-metrics.adapter.js';
import { createFixtureLogsAdapter } from './fixture-logs.adapter.js';
import { createFixtureTracesAdapter } from './fixture-traces.adapter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Configuration-based adapter selection (fixture vs live).
 * @param {{
 *   mode: 'fixture'|'live',
 *   fixturesRoot: string,
 *   scenarioCode?: string,
 *   prometheusUrl: string,
 *   lokiUrl: string,
 *   tempoUrl: string,
 *   timeoutMs: number,
 *   retryMax: number,
 *   prometheusSchema?: object,
 *   lokiSchema?: object,
 * }} config
 */
export function selectTelemetryAdapters(config) {
  if (config.mode === 'fixture') {
    return {
      mode: 'fixture',
      metricsQuery: createFixtureMetricsAdapter({
        fixturesRoot: config.fixturesRoot,
        scenarioCode: config.scenarioCode,
      }),
      logQuery: createFixtureLogsAdapter({
        fixturesRoot: config.fixturesRoot,
        scenarioCode: config.scenarioCode,
      }),
      traceQuery: createFixtureTracesAdapter({
        fixturesRoot: config.fixturesRoot,
        scenarioCode: config.scenarioCode,
      }),
    };
  }

  return {
    mode: 'live',
    metricsQuery: createPrometheusAdapter({
      baseUrl: config.prometheusUrl,
      timeoutMs: config.timeoutMs,
      retryMax: config.retryMax,
      schema: /** @type {any} */ (config.prometheusSchema),
    }),
    logQuery: createLokiAdapter({
      baseUrl: config.lokiUrl,
      timeoutMs: config.timeoutMs,
      retryMax: config.retryMax,
      schema: /** @type {any} */ (config.lokiSchema),
    }),
    traceQuery: createTempoAdapter({
      baseUrl: config.tempoUrl,
      timeoutMs: config.timeoutMs,
      retryMax: config.retryMax,
    }),
  };
}

/**
 * Default fixtures root: repo `/fixtures`.
 */
export function defaultFixturesRoot() {
  return path.resolve(__dirname, '../../../../fixtures');
}
