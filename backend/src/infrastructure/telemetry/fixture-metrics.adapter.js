import { normalizeMetricEvidence } from '../../domain/engines/telemetry-normalizer.js';
import { loadCompactFixture, locateOfficialFixture } from './fixture-compact-json.js';

/**
 * Fixture-backed MetricsQuery adapter.
 * @param {{ fixturesRoot: string, scenarioCode?: string }} options
 * @returns {import('../../application/ports/out/metrics-query.js').MetricsQuery & { missingFixtures: string[] }}
 */
export function createFixtureMetricsAdapter(options) {
  /** @type {string[]} */
  const missingFixtures = [];

  return {
    get missingFixtures() {
      return [...missingFixtures];
    },
    async query(request) {
      const scenarioCode = options.scenarioCode ?? request.labels?.scenario ?? '';
      if (!scenarioCode) {
        return { metricName: request.metricName ?? 'fixture', samples: [] };
      }
      const located = await locateOfficialFixture({
        fixturesRoot: options.fixturesRoot,
        scenarioCode,
        artifact: 'metrics',
      });
      if (!located.path) {
        missingFixtures.push(...located.missing);
        const error = new Error(
          `Official metrics fixture missing for scenario ${scenarioCode}: ${located.missing.join(', ')}`,
        );
        /** @type {any} */ (error).code = 'FIXTURE_MISSING';
        /** @type {any} */ (error).missing = located.missing;
        throw error;
      }

      const fixture = await loadCompactFixture(located.path);
      const samples = fixture.rows
        .filter((row) => String(row.service_id ?? row.serviceId) === request.service)
        .filter((row) => {
          const ts = String(row.observed_at);
          return ts >= request.from && ts <= request.to;
        })
        .map((row) => ({
          timestamp: String(row.observed_at),
          value: Number(row.value ?? row.metric_value ?? 0),
          labels: {
            service: request.service,
            ...(typeof row.labels === 'object' && row.labels
              ? /** @type {Record<string, string>} */ (row.labels)
              : {}),
          },
        }));

      const normalized = normalizeMetricEvidence({
        metricName: request.metricName ?? 'fixture_metric',
        samples,
      });
      return {
        metricName: normalized.metricName,
        samples: normalized.samples,
      };
    },
  };
}
