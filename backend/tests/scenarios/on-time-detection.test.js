import { describe, expect, it } from 'vitest';
import {
  OFFICIAL_FIXTURES_ROOT,
  createNoopTelemetryQueries,
  createStaticServices,
} from './helpers/scenario-harness.js';
import {
  loadCompactFixture,
  locateOfficialFixture,
} from '../../src/infrastructure/telemetry/fixture-compact-json.js';
import { createReplayFixture } from '../../src/application/use-cases/replay-fixture.js';
import { createCollectObservations } from '../../src/application/use-cases/collect-observations.js';
import { createDetectAnomaly } from '../../src/application/use-cases/detect-anomaly.js';
import { createDetectForRun } from '../../src/application/use-cases/detect-for-run.js';
import { createCollectAndDetect } from '../../src/application/use-cases/collect-and-detect.js';
import { createInMemoryEvidenceRepository } from '../../src/infrastructure/database/in-memory-evidence-repository.js';
import { createInMemoryTelemetryRepository } from '../../src/infrastructure/database/in-memory-telemetry-repository.js';
import { createInMemoryScenarioRunRepository } from '../../src/infrastructure/database/in-memory-scenario-run-repository.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { createInMemorySloConfigRepository } from '../../src/infrastructure/database/in-memory-slo-config-repository.js';
import { createInMemorySloEvaluationRepository } from '../../src/infrastructure/database/in-memory-slo-evaluation-repository.js';
import { createInMemoryAuditStore } from '../../src/infrastructure/audit/in-memory-audit-store.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';

const TIERS = [
  { tier: 1, longSeconds: 3600, shortSeconds: 300, threshold: 14.4 },
  { tier: 2, longSeconds: 21600, shortSeconds: 1800, threshold: 6 },
];

async function buildStack() {
  const clock = createSystemClockAdapter();
  const evidence = createInMemoryEvidenceRepository();
  const telemetry = createInMemoryTelemetryRepository();
  const scenarioRuns = createInMemoryScenarioRunRepository();
  const incidents = createInMemoryIncidentRepository();
  const sloConfigs = createInMemorySloConfigRepository();
  const sloEvaluations = createInMemorySloEvaluationRepository();
  const audit = createInMemoryAuditStore({ clock });
  const services = createStaticServices();

  for (const serviceId of ['payments-api', 'ledger-service']) {
    await sloConfigs.save({
      serviceId,
      version: 1,
      objective: 0.999,
      windowDays: 30,
      exclusionRules: ['ACTIVE_CANARY', 'MESH_LOCAL_REJECTION', 'DUPLICATE_RETRY', 'OFF_EDGE_PATH'],
      burnTiers: TIERS,
      active: true,
      createdBy: null,
    });
  }

  const collectObservations = createCollectObservations({
    ...createNoopTelemetryQueries(),
    evidence,
    telemetry,
    services,
    clock,
  });
  const detectAnomaly = createDetectAnomaly({ sloEvaluations, incidents, audit, clock });
  const detectForRun = createDetectForRun({ telemetry, sloConfigs, detectAnomaly, clock });
  const collectAndDetect = createCollectAndDetect({ collectObservations, detectForRun });
  const replayFixture = createReplayFixture({
    locateRequestsFixture: (scenarioCode) =>
      locateOfficialFixture({
        fixturesRoot: OFFICIAL_FIXTURES_ROOT,
        scenarioCode,
        artifact: 'requests',
      }),
    loadCompactFixture,
    scenarioRuns,
    telemetry,
    evidence,
    services,
    collectObservations,
    detectForRun,
    clock,
  });
  return { incidents, telemetry, scenarioRuns, replayFixture, collectAndDetect, detectForRun };
}

describe('on-time error detection (detect right after ingestion)', () => {
  it('A/D/H: user-visible edge errors open a DETECTED incident during the replay call itself', async () => {
    for (const scenarioCode of ['A', 'D', 'H']) {
      const stack = await buildStack();
      const result = await stack.replayFixture({ scenarioCode, serviceId: 'payments-api' });
      expect(result.detection, `scenario ${scenarioCode}`).toBeTruthy();
      expect(result.detectedIncidents, `scenario ${scenarioCode}`).toHaveLength(1);
      const stored = await stack.incidents.findById(result.detectedIncidents[0].id);
      expect(stored.status).toBe('DETECTED');
      expect(stored.runId).toBe(result.runId);
      expect(result.detection.evaluations[0].signals).toContain('SLI_BELOW_OBJECTIVE');
    }
  });

  it('B/C: canary-only failures and mesh-local rejections are excluded, so no incident opens', async () => {
    for (const scenarioCode of ['B', 'C']) {
      const stack = await buildStack();
      const result = await stack.replayFixture({ scenarioCode, serviceId: 'payments-api' });
      expect(result.detection, `scenario ${scenarioCode}`).toBeTruthy();
      expect(result.detectedIncidents, `scenario ${scenarioCode}`).toHaveLength(0);
      expect(await stack.incidents.list({})).toHaveLength(0);
    }
  });

  it('detect:false skips detection (e.g. SLO analysis page) and creates no incident', async () => {
    const stack = await buildStack();
    const result = await stack.replayFixture({ scenarioCode: 'A', serviceId: 'payments-api', detect: false });
    expect(result.detection).toBeNull();
    expect(await stack.incidents.list({})).toHaveLength(0);
  });

  it('pushed errors are detected in the same collect call; repeats reuse the open incident', async () => {
    const stack = await buildStack();
    const run = await stack.scenarioRuns.create({
      scenarioCode: null, source: 'LIVE', fixtureVersion: null, fixtureDigest: null,
      simulatedNow: null, status: 'RUNNING', endedAt: null, assumptions: {},
    });
    const now = Date.now();
    const obs = (i, outcome) => ({
      observation_key: `live-${i}`, request_key: `rk-${i}`, service_id: 'payments-api', route: '/pay',
      outcome, status_code: outcome === 'ERROR' ? 500 : 200, attempt_number: 1, is_canary: false,
      mesh_rejected: false, on_edge_path: true, latency_ms: 80,
      observed_at: new Date(now - (10 - i) * 1000).toISOString(),
    });

    // Healthy traffic first: nothing detected.
    const healthy = await stack.collectAndDetect({
      runId: run.id, serviceId: 'payments-api',
      from: new Date(now - 60_000).toISOString(), to: new Date(now).toISOString(),
      observations: [obs(1, 'SUCCESS'), obs(2, 'SUCCESS'), obs(3, 'SUCCESS')],
    });
    expect(healthy.observationsStored).toBe(3);
    expect(healthy.detectedIncidents).toHaveLength(0);

    // Errors arrive: detected in the very same call.
    const bad = await stack.collectAndDetect({
      runId: run.id, serviceId: 'payments-api',
      from: new Date(now - 60_000).toISOString(), to: new Date(now).toISOString(),
      observations: [obs(4, 'ERROR'), obs(5, 'ERROR'), obs(6, 'ERROR')],
    });
    expect(bad.detectedIncidents).toHaveLength(1);

    // More errors: same incident, no duplicate.
    const more = await stack.collectAndDetect({
      runId: run.id, serviceId: 'payments-api',
      from: new Date(now - 60_000).toISOString(), to: new Date(now).toISOString(),
      observations: [obs(7, 'ERROR')],
    });
    expect(more.detectedIncidents[0].id).toBe(bad.detectedIncidents[0].id);
    expect(await stack.incidents.list({ runId: run.id })).toHaveLength(1);
  });

  it('no new observations means no detection work (no write amplification)', async () => {
    const stack = await buildStack();
    const run = await stack.scenarioRuns.create({
      scenarioCode: null, source: 'LIVE', fixtureVersion: null, fixtureDigest: null,
      simulatedNow: null, status: 'RUNNING', endedAt: null, assumptions: {},
    });
    const result = await stack.collectAndDetect({
      runId: run.id, serviceId: 'payments-api',
      from: new Date(Date.now() - 1000).toISOString(), to: new Date().toISOString(),
    });
    expect(result.detection).toBeNull();
  });

  it('services without an active SLO config are reported as skipped, not silently ignored', async () => {
    const stack = await buildStack();
    const run = await stack.scenarioRuns.create({
      scenarioCode: null, source: 'LIVE', fixtureVersion: null, fixtureDigest: null,
      simulatedNow: null, status: 'RUNNING', endedAt: null, assumptions: {},
    });
    await stack.telemetry.appendObservation({
      runId: run.id, observationKey: 'k1', requestKey: 'r1', observedAt: new Date().toISOString(),
      serviceId: 'kyc-service', route: '/kyc', outcome: 'ERROR', statusCode: 500, attemptNumber: 1,
      isCanary: false, meshRejected: false, onEdgePath: true, latencyMs: 10, traceId: null, raw: {},
    });
    const result = await stack.detectForRun({ runId: run.id });
    expect(result.skipped).toEqual([{ serviceId: 'kyc-service', reason: 'NO_ACTIVE_SLO_CONFIG' }]);
    expect(result.detectedIncidents).toHaveLength(0);
  });
});
