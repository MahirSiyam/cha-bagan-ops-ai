import { normalizeTraceEvidence } from '../../domain/engines/telemetry-normalizer.js';
import { loadCompactFixture, locateOfficialFixture } from './fixture-compact-json.js';

/**
 * @param {{ fixturesRoot: string, scenarioCode?: string }} options
 * @returns {import('../../application/ports/out/trace-query.js').TraceQuery & { missingFixtures: string[] }}
 */
export function createFixtureTracesAdapter(options) {
  /** @type {string[]} */
  const missingFixtures = [];

  return {
    get missingFixtures() {
      return [...missingFixtures];
    },
    async query(request) {
      const scenarioCode = options.scenarioCode ?? '';
      if (!scenarioCode) {
        return { spans: [] };
      }
      const located = await locateOfficialFixture({
        fixturesRoot: options.fixturesRoot,
        scenarioCode,
        artifact: 'traces',
      });
      if (!located.path) {
        missingFixtures.push(...located.missing);
        const error = new Error(
          `Official traces fixture missing for scenario ${scenarioCode}: ${located.missing.join(', ')}`,
        );
        /** @type {any} */ (error).code = 'FIXTURE_MISSING';
        /** @type {any} */ (error).missing = located.missing;
        throw error;
      }

      const fixture = await loadCompactFixture(located.path);
      const spans = fixture.rows
        .filter((row) =>
          request.service
            ? String(row.service_id ?? row.serviceId) === request.service
            : true,
        )
        .filter((row) =>
          request.traceId
            ? String(row.trace_id ?? row.traceId) === request.traceId
            : true,
        )
        .map((row) => ({
          spanId: String(row.span_id ?? row.spanId ?? ''),
          parentSpanId: row.parent_span_id ?? row.parentSpanId ?? null,
          name: String(row.name ?? row.span_name ?? 'span'),
          service: String(row.service_id ?? row.serviceId ?? ''),
          startTime: String(row.observed_at),
          durationMs: Number(row.latency_ms ?? row.duration_ms ?? 0),
          status: row.status == null ? null : String(row.status),
        }));

      const traceId =
        request.traceId ??
        (spans[0] ? String(fixture.rows[0]?.trace_id ?? fixture.rows[0]?.traceId ?? '') : undefined);

      return normalizeTraceEvidence({ traceId, spans });
    },
  };
}
