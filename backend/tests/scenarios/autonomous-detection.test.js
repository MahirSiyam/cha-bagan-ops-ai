import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXCLUSION_RULES,
  createNoopTelemetryQueries,
  createStaticServices,
  loadScenarioObservations,
} from './helpers/scenario-harness.js';
import { createCollectObservations } from '../../src/application/use-cases/collect-observations.js';
import { createDetectAnomaly } from '../../src/application/use-cases/detect-anomaly.js';
import { createCorrelateTelemetry } from '../../src/application/use-cases/correlate-telemetry.js';
import { createDetectIncidents } from '../../src/application/use-cases/detect-incidents.js';
import { createPollTelemetry } from '../../src/application/use-cases/poll-telemetry.js';
import { createInMemoryEvidenceRepository } from '../../src/infrastructure/database/in-memory-evidence-repository.js';
import { createInMemoryTelemetryRepository } from '../../src/infrastructure/database/in-memory-telemetry-repository.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { createInMemorySloConfigRepository } from '../../src/infrastructure/database/in-memory-slo-config-repository.js';
import { createInMemorySloEvaluationRepository } from '../../src/infrastructure/database/in-memory-slo-evaluation-repository.js';
import { createInMemoryTelemetryPollStateRepository } from '../../src/infrastructure/database/in-memory-telemetry-poll-state-repository.js';
import { createInMemoryIncidentDetectionRepository } from '../../src/infrastructure/database/in-memory-incident-detection-repository.js';
import { createInMemoryAuditStore } from '../../src/infrastructure/audit/in-memory-audit-store.js';

/**
 * Autonomous detection through the REAL poll-use-case with CONTROLLED (fake) Prometheus and
 * Loki ports. These are NOT live-integration tests: the sources are in-process fakes whose
 * data is derived from the official A–H fixtures. Live-source verification is documented
 * separately (docs/poll-worker.md).
 */

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const TIERS = [
  { tier: 1, longSeconds: 3600, shortSeconds: 300, threshold: 14.4 },
  { tier: 2, longSeconds: 21600, shortSeconds: 1800, threshold: 6 },
];
const T0 = Date.parse('2026-12-05T10:00:00.000Z');

/** Aggregate series (label-set counts) from request observations. Never per-request data. */
function aggregateFrom(observations, serviceId, nowMs, windowSeconds = 60) {
  const groups = new Map();
  for (const o of observations.filter((x) => x.serviceId === serviceId)) {
    const series = {
      status: o.statusCode,
      route: o.route,
      pod: o.pod ?? null,
      version: null,
      canary: o.isCanary,
      meshRejected: o.meshRejected,
      onEdgePath: o.onEdgePath,
      attempt: o.attemptNumber,
    };
    const key = JSON.stringify(series);
    const g = groups.get(key) ?? { ...series, requests: 0 };
    g.requests += 1;
    groups.set(key, g);
  }
  return {
    service: serviceId,
    from: new Date(nowMs - windowSeconds * 1000).toISOString(),
    to: new Date(nowMs).toISOString(),
    windowSeconds,
    series: [...groups.values()],
    latency: null,
    lastSampleAt: new Date(nowMs - 1000).toISOString(),
    counterResets: 0,
    queries: { requests: `sum by (...) (increase(http_requests_total{service="${serviceId}"}[${windowSeconds}s]))` },
  };
}

function logsFrom(observations, serviceId, nowMs) {
  return observations
    .filter((o) => o.serviceId === serviceId)
    .map((o, i) => {
      const ms = nowMs - 10_000 - i * 100;
      return {
        timestamp: new Date(ms).toISOString(),
        tsNs: `${ms}000000`,
        message: 'request',
        fields: {
          service: serviceId,
          route: o.route,
          status_code: o.statusCode,
          canary: o.isCanary,
          mesh_rejected: o.meshRejected,
          traffic_source: o.onEdgePath ? 'edge' : 'internal',
          request_id: `req-${serviceId}-${i}`,
          attempt: o.attemptNumber,
          ...(o.pod ? { pod: o.pod } : {}),
        },
        streamLabels: { service_name: serviceId },
      };
    });
}

async function buildHarness({ serviceIds = ['payments-api', 'ledger-service'], allowLogOnly = false } = {}) {
  const state = { nowMs: T0 };
  const clock = { now: () => new Date(state.nowMs), nowIso: () => new Date(state.nowMs).toISOString() };
  const evidence = createInMemoryEvidenceRepository();
  const telemetry = createInMemoryTelemetryRepository();
  const incidents = createInMemoryIncidentRepository();
  const sloConfigs = createInMemorySloConfigRepository();
  const sloEvaluations = createInMemorySloEvaluationRepository();
  const incidentDetections = createInMemoryIncidentDetectionRepository();
  const pollState = createInMemoryTelemetryPollStateRepository();
  const audit = createInMemoryAuditStore({ clock });
  const services = createStaticServices();

  for (const serviceId of serviceIds) {
    await sloConfigs.save({
      serviceId, version: 1, objective: 0.999, windowDays: 30,
      exclusionRules: DEFAULT_EXCLUSION_RULES, burnTiers: TIERS, active: true, createdBy: null,
    });
  }

  /** Mutable fake sources. */
  const sources = {
    aggregates: new Map(), // serviceId -> (windowSeconds) => aggregate | Error
    logs: new Map(), // serviceId -> entries | Error
    logCalls: [],
    promCalls: [],
    promDown: false,
    lokiDown: false,
  };
  const metricsQuery = {
    async query() { return { metricName: 'noop', samples: [] }; },
    async queryAggregate(req) {
      sources.promCalls.push(req);
      if (sources.promDown) throw new Error('ECONNREFUSED prometheus');
      const make = sources.aggregates.get(req.service);
      if (!make) return { service: req.service, from: req.to, to: req.to, windowSeconds: req.windowSeconds, series: [], lastSampleAt: null, counterResets: 0, queries: {} };
      return make(req.windowSeconds);
    },
  };
  const logQuery = {
    async query() { return { entries: [] }; },
    async queryRequests(req) {
      sources.logCalls.push(req);
      if (sources.lokiDown) throw new Error('ECONNREFUSED loki');
      const entries = sources.logs.get(req.service) ?? [];
      return { entries, truncated: false, lastTimestamp: null, pages: 1, malformed: 0, query: `{service_name="${req.service}"} | json` };
    },
  };

  const collectObservations = createCollectObservations({
    ...createNoopTelemetryQueries(), evidence, telemetry, services, clock,
  });
  const detectAnomaly = createDetectAnomaly({ sloEvaluations, incidents, incidentDetections, audit, clock });
  const detectIncidents = createDetectIncidents({ detectAnomaly, minEligibleRequests: 1 });
  const correlate = createCorrelateTelemetry({ allowLogOnly });

  const makePoller = (workerId = 'worker-1') =>
    createPollTelemetry({
      metricsQuery, logQuery, collectObservations, evidence, pollState, sloConfigs,
      correlate, detectIncidents, autoInvestigate: null, clock, workerId,
      config: {
        mode: 'live', queryWindowMs: 60_000, overlapMs: 5_000, maxCatchUpMs: 3_600_000,
        staleMs: 60_000, leaseTtlMs: 45_000, bucketMs: 60_000, autoDetectionEnabled: true,
      },
    });

  return {
    state, clock, sources, incidents, pollState, sloEvaluations, incidentDetections, telemetry,
    poll: makePoller(), makePoller,
    advance(ms) { state.nowMs += ms; },
  };
}

const poll = (h, serviceId) => h.poll({ runId: RUN_ID, serviceId });

describe('autonomous detection: official scenarios through the live poll path', () => {
  // Expected outcome follows from the deterministic rules + the fixture evidence, not from
  // the scenario letter: eligible edge failures open an incident; excluded or off-edge
  // failures do not.
  const cases = [
    { code: 'A', serviceId: 'payments-api', incident: true },
    { code: 'B', serviceId: 'payments-api', incident: false }, // canary-only failures
    { code: 'C', serviceId: 'payments-api', incident: false }, // mesh-local rejections
    { code: 'D', serviceId: 'payments-api', incident: true },
    { code: 'E', serviceId: 'payments-api', incident: true },
    { code: 'F', serviceId: 'payments-api', incident: true },
    { code: 'G', serviceId: 'ledger-service', incident: false }, // internal ledger errors
    { code: 'H', serviceId: 'payments-api', incident: true },
  ];

  for (const c of cases) {
    it(`${c.code}: ${c.incident ? 'opens' : 'does not open'} an incident from polled aggregates + logs`, async () => {
      const h = await buildHarness();
      const { observations } = await loadScenarioObservations(c.code);
      h.sources.aggregates.set(c.serviceId, (w) => aggregateFrom(observations, c.serviceId, h.state.nowMs, w));
      h.sources.logs.set(c.serviceId, logsFrom(observations, c.serviceId, h.state.nowMs));

      const result = await poll(h, c.serviceId);
      expect(result.status).toBe('SUCCEEDED');
      expect(result.detection.source).toBe('METRICS');
      const stored = await h.incidents.list({ runId: RUN_ID });
      expect(stored.length, JSON.stringify(result.detection)).toBe(c.incident ? 1 : 0);
      if (c.incident) {
        expect(result.detection.incidentCreated).toBe(true);
        expect(stored[0].status).toBe('DETECTED');
        expect(stored[0].runId).toBe(RUN_ID);
        const detections = await h.incidentDetections.listByIncident(stored[0].id);
        expect(detections).toHaveLength(1);
        expect(detections[0].signals.map((sig) => sig.code ?? sig)).toContain('SLI_BELOW_OBJECTIVE');
      } else {
        expect(result.detection.incidentWorthy).toBe(false);
      }
    });
  }

  it('E: the single-pod concentration is reported alongside the (unchanged) incident rules', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('E');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    const result = await poll(h, 'payments-api');
    expect(result.detection.singlePodFailure?.pod).toBe('payments-api-7f9c');
  });

  it('metrics and logs describing the same traffic are not double counted', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    h.sources.logs.set('payments-api', logsFrom(observations, 'payments-api', h.state.nowMs));
    const result = await poll(h, 'payments-api');
    expect(result.detection.source).toBe('METRICS');
    expect(result.detection.eligibleCount).toBe(observations.length); // 5 aggregate requests, not 10
    expect(result.detection.failureCount).toBe(5);
  });
});

describe('autonomous detection: dedupe, recurrence, buckets', () => {
  it('repeated polls of the same failure keep ONE incident and one detection per bucket', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));

    const first = await poll(h, 'payments-api');
    const sameBucket = await poll(h, 'payments-api'); // identical clock => identical bucket
    h.advance(60_000);
    const nextBucket = await poll(h, 'payments-api');

    expect(first.detection.incidentCreated).toBe(true);
    expect(sameBucket.detection.incidentCreated).toBe(false);
    expect(nextBucket.detection.incidentCreated).toBe(false);
    const stored = await h.incidents.list({ runId: RUN_ID });
    expect(stored).toHaveLength(1);
    expect(nextBucket.detection.incidentId).toBe(stored[0].id);
    const detections = await h.incidentDetections.listByIncident(stored[0].id);
    expect(detections).toHaveLength(2); // one per time bucket, idempotent within a bucket
  });

  it('SLI evaluations are bucketed: re-polling the same bucket upserts instead of inserting', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    await poll(h, 'payments-api');
    await poll(h, 'payments-api');
    await poll(h, 'payments-api');
    expect(h.sloEvaluations._counts().sli).toBe(1);
    h.advance(60_000);
    await poll(h, 'payments-api');
    expect(h.sloEvaluations._counts().sli).toBe(2);
  });

  it('a recurrence after resolution opens a new incident linked to the resolved one', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    const first = await poll(h, 'payments-api');
    const original = await h.incidents.findById(first.detection.incidentId);
    await h.incidents.save({ ...original, status: 'RESOLVED', resolvedAt: h.clock.nowIso() });

    h.advance(120_000);
    const again = await poll(h, 'payments-api');
    expect(again.detection.incidentCreated).toBe(true);
    expect(again.detection.incidentId).not.toBe(original.id);
    expect(again.detection.recurrenceOf).toBe(original.id);
  });
});

describe('autonomous detection: insufficient evidence and source health', () => {
  it('missing classification labels => recorded insufficient evidence, no incident', async () => {
    const h = await buildHarness();
    h.sources.aggregates.set('payments-api', (w) => ({
      service: 'payments-api', from: 'x', to: 'y', windowSeconds: w,
      series: [{ status: 500, route: '/pay', pod: null, version: null, canary: null, meshRejected: null, onEdgePath: null, attempt: null, requests: 50 }],
      latency: null, lastSampleAt: new Date(h.state.nowMs - 1000).toISOString(), counterResets: 0, queries: {},
    }));
    const result = await poll(h, 'payments-api');
    expect(result.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(result.detection.outcome).toBe('INSUFFICIENT_EVIDENCE');
    expect(await h.incidents.list({})).toHaveLength(0);
  });

  it('error logs alone never produce an error rate (no metrics => no SLI)', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.logs.set('payments-api', logsFrom(observations, 'payments-api', h.state.nowMs));
    const result = await poll(h, 'payments-api');
    expect(result.detection.outcome).toBe('INSUFFICIENT_EVIDENCE');
    expect(await h.incidents.list({})).toHaveLength(0);
    // The logs were still ingested as evidence (observations), just not turned into a rate.
    expect(result.status === 'INSUFFICIENT_EVIDENCE' || result.status === 'SUCCEEDED').toBe(true);
  });

  it('zero traffic is an explicit no-incident result', async () => {
    const h = await buildHarness();
    h.sources.aggregates.set('payments-api', (w) => ({
      service: 'payments-api', from: 'x', to: 'y', windowSeconds: w,
      series: [{ status: 200, route: '/pay', pod: null, version: null, canary: false, meshRejected: false, onEdgePath: true, attempt: 1, requests: 0 }],
      latency: null, lastSampleAt: new Date(h.state.nowMs - 1000).toISOString(), counterResets: 0, queries: {},
    }));
    const result = await poll(h, 'payments-api');
    expect(result.detection.outcome).toBe('INSUFFICIENT_EVIDENCE');
    expect(result.detection.insufficient.code).toBe('ZERO_TRAFFIC');
    expect(await h.incidents.list({})).toHaveLength(0);
  });

  it('stale metrics are not trusted', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => ({
      ...aggregateFrom(observations, 'payments-api', h.state.nowMs, w),
      lastSampleAt: new Date(h.state.nowMs - 10 * 60_000).toISOString(),
    }));
    const result = await poll(h, 'payments-api');
    expect(result.detection.outcome).toBe('INSUFFICIENT_EVIDENCE');
    expect(await h.incidents.list({})).toHaveLength(0);
  });

  it('both sources down => FAILED cycle, degraded health recorded, NO application incident', async () => {
    const h = await buildHarness();
    h.sources.promDown = true;
    h.sources.lokiDown = true;
    const result = await poll(h, 'payments-api');
    expect(result.status).toBe('FAILED');
    expect(await h.incidents.list({})).toHaveLength(0);
    const health = await h.pollState.listSourceHealth();
    expect(health.find((s) => s.source === 'PROMETHEUS')?.status).toBe('DOWN');
    expect(health.find((s) => s.source === 'LOKI')?.status).toBe('DOWN');
  });

  it('one source down => DEGRADED, and the checkpoint of the failed source does not advance', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    h.sources.lokiDown = true;
    const result = await poll(h, 'payments-api');
    expect(result.status).toBe('DEGRADED');
    expect(await h.pollState.getCheckpoint(RUN_ID, 'payments-api', 'LOKI')).toBeNull();
    expect(await h.pollState.getCheckpoint(RUN_ID, 'payments-api', 'PROMETHEUS')).not.toBeNull();
    // Prometheus alone is authoritative for the SLI, so detection still works.
    expect(result.detection.incidentCreated).toBe(true);
  });

  it('a service without an active SLO config is skipped and recorded', async () => {
    const h = await buildHarness({ serviceIds: ['payments-api'] });
    const result = await poll(h, 'kyc-service');
    expect(result.status).toBe('SKIPPED_NO_SLO');
  });
});

describe('autonomous detection: checkpoints, overlap, concurrency', () => {
  it('checkpoints advance, the next window overlaps, and overlapping logs are deduplicated', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    // Logs sit inside the overlap region so the next poll re-reads them.
    const entries = logsFrom(observations, 'payments-api', h.state.nowMs).map((e) => ({
      ...e,
      timestamp: new Date(h.state.nowMs - 2_000).toISOString(),
    }));
    h.sources.logs.set('payments-api', entries);

    const first = await poll(h, 'payments-api');
    const cp1 = await h.pollState.getCheckpoint(RUN_ID, 'payments-api', 'LOKI');
    expect(Date.parse(cp1.watermark)).toBe(h.state.nowMs);
    expect(first.detection).toBeTruthy();

    h.advance(15_000);
    await poll(h, 'payments-api');
    const second = h.sources.logCalls.at(-1);
    expect(Date.parse(second.from)).toBe(T0 - 5_000); // watermark - overlap
    const exec = (await h.pollState.listExecutions({ runId: RUN_ID }))[0];
    expect(exec.observationsStored).toBe(0);
    expect(exec.observationsDuplicate).toBeGreaterThan(0);
    const cp2 = await h.pollState.getCheckpoint(RUN_ID, 'payments-api', 'LOKI');
    expect(Date.parse(cp2.watermark)).toBeGreaterThan(Date.parse(cp1.watermark));
  });

  it('a restarted worker (new instance, same state) resumes from the persisted checkpoint', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    await poll(h, 'payments-api');
    h.advance(45_000);
    const restarted = h.makePoller('worker-after-restart');
    await restarted({ runId: RUN_ID, serviceId: 'payments-api' });
    const call = h.sources.logCalls.at(-1);
    expect(Date.parse(call.from)).toBe(T0 - 5_000);
    expect(await h.incidents.list({})).toHaveLength(1); // still ONE incident
  });

  it('late-arriving logs inside the overlap are ingested on the next poll (no silent loss)', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    const all = logsFrom(observations, 'payments-api', h.state.nowMs).map((e) => ({
      ...e, timestamp: new Date(h.state.nowMs - 2_000).toISOString(),
    }));
    h.sources.logs.set('payments-api', all.slice(0, 2));
    await poll(h, 'payments-api');
    h.sources.logs.set('payments-api', all); // 3 more lines "arrive late" with older timestamps
    h.advance(3_000);
    await poll(h, 'payments-api');
    const exec = (await h.pollState.listExecutions({ runId: RUN_ID }))[0];
    expect(exec.observationsStored).toBe(all.length - 2);
    expect(exec.observationsDuplicate).toBeGreaterThanOrEqual(2);
  });

  it('two workers polling the same run/service at once: exactly one runs, the other is skipped', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    const a = h.makePoller('worker-a');
    const b = h.makePoller('worker-b');
    const [ra, rb] = await Promise.all([
      a({ runId: RUN_ID, serviceId: 'payments-api' }),
      b({ runId: RUN_ID, serviceId: 'payments-api' }),
    ]);
    const statuses = [ra.status, rb.status].sort();
    expect(statuses).toContain('SKIPPED_LOCKED');
    expect(statuses.filter((s) => s !== 'SKIPPED_LOCKED')).toHaveLength(1);
    expect(await h.incidents.list({})).toHaveLength(1);
  });

  it('a second instance polling right after the first is skipped as redundant (minPollIntervalMs)', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    const mk = (workerId) =>
      createPollTelemetry({
        metricsQuery: { async query() { return { samples: [] }; }, async queryAggregate(req) { return h.sources.aggregates.get(req.service)(req.windowSeconds); } },
        logQuery: { async query() { return { entries: [] }; }, async queryRequests() { return { entries: [], truncated: false, lastTimestamp: null, pages: 1, malformed: 0, query: 'q' }; } },
        collectObservations: async () => ({ observationsStored: 0, duplicatesSkipped: 0, warnings: [] }),
        evidence: createInMemoryEvidenceRepository(), pollState: h.pollState,
        sloConfigs: { async list() { return [{ id: 'cfg', serviceId: 'payments-api', objective: 0.999, windowDays: 30, exclusionRules: DEFAULT_EXCLUSION_RULES, burnTiers: TIERS, active: true }]; } },
        correlate: createCorrelateTelemetry({}), detectIncidents: async () => ({ outcome: 'EVALUATED', signals: [] }),
        clock: h.clock, workerId,
        config: { mode: 'live', queryWindowMs: 60_000, overlapMs: 5_000, maxCatchUpMs: 3_600_000, staleMs: 60_000, leaseTtlMs: 45_000, bucketMs: 60_000, autoDetectionEnabled: true, minPollIntervalMs: 7_500 },
      });
    const a = mk('instance-a');
    const b = mk('instance-b');
    const first = await a({ runId: RUN_ID, serviceId: 'payments-api' });
    h.advance(3_000);
    const second = await b({ runId: RUN_ID, serviceId: 'payments-api' });
    h.advance(10_000);
    const third = await b({ runId: RUN_ID, serviceId: 'payments-api' });
    expect(first.status).toBe('SUCCEEDED');
    expect(second.status).toBe('SKIPPED_RECENT');
    expect(third.status).toBe('SUCCEEDED');
    // the redundant cycle did not keep the lease
    expect(await h.pollState.tryAcquireLease({ key: `telemetry-poll:${RUN_ID}:payments-api`, holder: 'c', ttlMs: 1000, now: h.clock.nowIso() })).toBe(true);
  });

  it('logs tagged with another run are ignored (run isolation)', async () => {
    const h = await buildHarness();
    const { observations } = await loadScenarioObservations('H');
    h.sources.aggregates.set('payments-api', (w) => aggregateFrom(observations, 'payments-api', h.state.nowMs, w));
    h.sources.logs.set(
      'payments-api',
      logsFrom(observations, 'payments-api', h.state.nowMs).map((e) => ({ ...e, fields: { ...e.fields, run_id: 'someone-elses-run' } })),
    );
    const result = await poll(h, 'payments-api');
    const exec = (await h.pollState.listExecutions({ runId: RUN_ID }))[0];
    expect(exec.observationsStored).toBe(0);
    expect(result.warnings.join(' ')).toMatch(/FOREIGN_RUN/);
  });

  it('fixture mode never polls', async () => {
    const h = await buildHarness();
    const fixtureModePoll = (await import('../../src/application/use-cases/poll-telemetry.js')).createPollTelemetry({
      metricsQuery: {}, logQuery: {}, collectObservations: async () => ({}), evidence: {}, pollState: h.pollState,
      sloConfigs: {}, correlate: () => ({}), detectIncidents: async () => ({}), clock: h.clock, workerId: 'w',
      config: { mode: 'fixture', queryWindowMs: 1, overlapMs: 0, maxCatchUpMs: 1, staleMs: 1, leaseTtlMs: 1, bucketMs: 1, autoDetectionEnabled: true },
    });
    const result = await fixtureModePoll({ runId: RUN_ID, serviceId: 'payments-api' });
    expect(result.status).toBe('SKIPPED_FIXTURE_MODE');
  });
});
