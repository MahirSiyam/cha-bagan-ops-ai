import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createFixtureMetricsAdapter } from '../../src/infrastructure/telemetry/fixture-metrics.adapter.js';
import { createPrometheusAdapter } from '../../src/infrastructure/telemetry/prometheus.adapter.js';
import { selectTelemetryAdapters } from '../../src/infrastructure/telemetry/select-telemetry-adapters.js';
import { createCollectObservations } from '../../src/application/use-cases/collect-observations.js';
import { createRetrieveEvidence } from '../../src/application/use-cases/retrieve-evidence.js';
import { createReplayFixture } from '../../src/application/use-cases/replay-fixture.js';
import { createInMemoryEvidenceRepository } from '../../src/infrastructure/database/in-memory-evidence-repository.js';
import { createInMemoryTelemetryRepository } from '../../src/infrastructure/database/in-memory-telemetry-repository.js';
import { createInMemoryScenarioRunRepository } from '../../src/infrastructure/database/in-memory-scenario-run-repository.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';
import { createGitChangeAdapter } from '../../src/infrastructure/change-events/git-change.adapter.js';
import {
  loadCompactFixture,
  locateOfficialFixture,
} from '../../src/infrastructure/telemetry/fixture-compact-json.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const testFixturesRoot = path.resolve(__dirname, '../fixtures');

describe('telemetry adapters and use cases', () => {
  it('switches fixture vs live adapters by configuration', () => {
    const fixture = selectTelemetryAdapters({
      mode: 'fixture',
      fixturesRoot: testFixturesRoot,
      scenarioCode: 'SYNTH',
      prometheusUrl: 'http://prometheus',
      lokiUrl: 'http://loki',
      tempoUrl: 'http://tempo',
      timeoutMs: 1000,
      retryMax: 1,
    });
    const live = selectTelemetryAdapters({
      mode: 'live',
      fixturesRoot: testFixturesRoot,
      prometheusUrl: 'http://prometheus',
      lokiUrl: 'http://loki',
      tempoUrl: 'http://tempo',
      timeoutMs: 1000,
      retryMax: 1,
    });
    expect(fixture.mode).toBe('fixture');
    expect(live.mode).toBe('live');
    expect(fixture.metricsQuery).not.toBe(live.metricsQuery);
  });

  it('reports missing official fixtures instead of inventing them', async () => {
    const adapter = createFixtureMetricsAdapter({
      fixturesRoot: testFixturesRoot,
      scenarioCode: 'A',
    });
    await expect(
      adapter.query({
        service: 'payments-api',
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-01-01T01:00:00.000Z',
      }),
    ).rejects.toMatchObject({ code: 'FIXTURE_MISSING' });
  });

  it('normalizes live prometheus payloads through ACL via adapter', async () => {
    const adapter = createPrometheusAdapter({
      baseUrl: 'http://prometheus.local',
      http: {
        async getJson() {
          return {
            data: {
              result: [
                {
                  metric: { service: 'payments-api', route: '/pay' },
                  values: [[1_704_067_200, '3']],
                },
              ],
            },
          };
        },
      },
    });
    const result = await adapter.query({
      service: 'payments-api',
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-01T01:00:00.000Z',
      metricName: 'http_requests_total',
    });
    expect(result.samples).toHaveLength(1);
    expect(result.samples[0].labels.service).toBe('payments-api');
  });

  it('deduplicates observations and keeps history readable after source failure', async () => {
    const evidence = createInMemoryEvidenceRepository();
    const telemetry = createInMemoryTelemetryRepository();
    const clock = createSystemClockAdapter();
    let metricsCalls = 0;

    const collect = createCollectObservations({
      metricsQuery: {
        async query() {
          metricsCalls += 1;
          if (metricsCalls > 1) {
            throw new Error('prometheus down');
          }
          return {
            metricName: 'http_requests_total',
            samples: [
              {
                timestamp: '2026-01-01T00:00:00.000Z',
                value: 1,
                labels: { service: 'payments-api' },
              },
            ],
          };
        },
      },
      logQuery: { async query() { return { entries: [] }; } },
      traceQuery: { async query() { return { spans: [] }; } },
      changeEvent: createGitChangeAdapter({}),
      evidence,
      telemetry,
      services: null,
      clock,
    });

    const observation = {
      observation_key: 'obs-dup',
      service_id: 'payments-api',
      route: '/pay',
      outcome: 'SUCCESS',
      attempt_number: 1,
      observed_at: '2026-01-01T00:00:10.000Z',
      status_code: 200,
      is_canary: false,
      mesh_rejected: false,
      on_edge_path: true,
      latency_ms: 10,
    };

    const first = await collect({
      runId: 'run-1',
      serviceId: 'payments-api',
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-01T01:00:00.000Z',
      observations: [observation],
    });
    expect(first.observationsStored).toBe(1);

    const second = await collect({
      runId: 'run-1',
      serviceId: 'payments-api',
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-01T01:00:00.000Z',
      observations: [observation],
    });
    expect(second.duplicatesSkipped).toBeGreaterThanOrEqual(1);
    expect(second.warnings.some((w) => w.includes('prometheus down'))).toBe(true);

    const retrieve = createRetrieveEvidence({ evidence, telemetry });
    const history = await retrieve({
      runId: 'run-1',
      includeObservations: true,
    });
    expect(history.observations).toHaveLength(1);
    expect(history.evidence.length).toBeGreaterThan(0);
  });

  it('replays synthetic compact fixture and isolates scenario runs', async () => {
    const evidence = createInMemoryEvidenceRepository();
    const telemetry = createInMemoryTelemetryRepository();
    const scenarioRuns = createInMemoryScenarioRunRepository();
    const clock = createSystemClockAdapter();

    const collect = createCollectObservations({
      metricsQuery: { async query() { return { metricName: 'x', samples: [] }; } },
      logQuery: { async query() { return { entries: [] }; } },
      traceQuery: { async query() { return { spans: [] }; } },
      changeEvent: { async listChanges() { return []; } },
      evidence,
      telemetry,
      services: {
        async list() {
          return [
            {
              id: 'payments-api',
              name: 'Payments API',
              teamId: 'TEAM-PAYMENTS',
              onEdgePath: true,
              description: null,
              active: true,
            },
          ];
        },
        async findById() { return null; },
        async save(s) { return s; },
        async listDependencies() { return []; },
      },
      clock,
    });

    const replay = createReplayFixture({
      locateRequestsFixture: (scenarioCode) =>
        locateOfficialFixture({
          fixturesRoot: testFixturesRoot,
          scenarioCode,
          artifact: 'requests',
        }),
      loadCompactFixture,
      scenarioRuns,
      telemetry,
      evidence,
      services: {
        async list() {
          return [
            {
              id: 'payments-api',
              name: 'Payments API',
              teamId: 'TEAM-PAYMENTS',
              onEdgePath: true,
              description: null,
              active: true,
            },
          ];
        },
        async findById() { return null; },
        async save(s) { return s; },
        async listDependencies() { return []; },
      },
      collectObservations: collect,
      clock,
    });

    const result = await replay({ scenarioCode: 'SYNTH' });
    expect(result.observationsStored).toBe(2);
    expect(result.runId).toBeTruthy();

    const runA = await scenarioRuns.findById(result.runId);
    expect(runA?.scenarioCode).toBe('SYNTH');
    expect(runA?.status).toBe('COMPLETED');

    const again = await replay({ scenarioCode: 'SYNTH' });
    expect(again.runId).not.toBe(result.runId);
  });
});
