import { normalizeLogEvidence } from '../../domain/engines/telemetry-normalizer.js';
import { loadCompactFixture, locateOfficialFixture } from './fixture-compact-json.js';

/**
 * @param {{ fixturesRoot: string, scenarioCode?: string }} options
 * @returns {import('../../application/ports/out/log-query.js').LogQuery & { missingFixtures: string[] }}
 */
export function createFixtureLogsAdapter(options) {
  /** @type {string[]} */
  const missingFixtures = [];

  return {
    get missingFixtures() {
      return [...missingFixtures];
    },
    async query(request) {
      const scenarioCode = options.scenarioCode ?? '';
      if (!scenarioCode) {
        return { entries: [] };
      }
      const located = await locateOfficialFixture({
        fixturesRoot: options.fixturesRoot,
        scenarioCode,
        artifact: 'logs',
      });
      if (!located.path) {
        missingFixtures.push(...located.missing);
        const error = new Error(
          `Official logs fixture missing for scenario ${scenarioCode}: ${located.missing.join(', ')}`,
        );
        /** @type {any} */ (error).code = 'FIXTURE_MISSING';
        /** @type {any} */ (error).missing = located.missing;
        throw error;
      }

      const fixture = await loadCompactFixture(located.path);
      const entries = fixture.rows
        .filter((row) => String(row.service_id ?? row.serviceId) === request.service)
        .filter((row) => {
          const ts = String(row.observed_at);
          return ts >= request.from && ts <= request.to;
        })
        .map((row) => ({
          timestamp: String(row.observed_at),
          level: String(row.level ?? 'info'),
          message: String(row.message ?? row.log_message ?? ''),
          fields: {
            response_flags: row.response_flags ?? row.responseFlags,
            ...(typeof row.fields === 'object' && row.fields
              ? /** @type {Record<string, unknown>} */ (row.fields)
              : {}),
          },
        }));

      return normalizeLogEvidence({ entries });
    },
  };
}
