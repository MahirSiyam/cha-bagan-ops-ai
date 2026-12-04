import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadCompactFixture,
  locateOfficialFixture,
} from '../../../src/infrastructure/telemetry/fixture-compact-json.js';
import { createReplayFixture } from '../../../src/application/use-cases/replay-fixture.js';
import { createCollectObservations } from '../../../src/application/use-cases/collect-observations.js';
import { createInMemoryEvidenceRepository } from '../../../src/infrastructure/database/in-memory-evidence-repository.js';
import { createInMemoryTelemetryRepository } from '../../../src/infrastructure/database/in-memory-telemetry-repository.js';
import { createInMemoryScenarioRunRepository } from '../../../src/infrastructure/database/in-memory-scenario-run-repository.js';
import { createSystemClockAdapter } from '../../../src/infrastructure/clock/system-clock.adapter.js';
import { normalizeRequestObservation } from '../../../src/domain/engines/telemetry-normalizer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Repo-root fixtures/ (official A–H). */
export const OFFICIAL_FIXTURES_ROOT = path.resolve(
  __dirname,
  '../../../../fixtures',
);

export const DEFAULT_EXCLUSION_RULES = [
  'ACTIVE_CANARY',
  'MESH_LOCAL_REJECTION',
  'DUPLICATE_RETRY',
  'OFF_EDGE_PATH',
];

export const KNOWN_SERVICES = [
  {
    id: 'gateway-edge',
    name: 'Gateway',
    teamId: 'TEAM-EDGE',
    onEdgePath: true,
    description: null,
    active: true,
  },
  {
    id: 'payments-api',
    name: 'Payments API',
    teamId: 'TEAM-PAYMENTS',
    onEdgePath: true,
    description: null,
    active: true,
  },
  {
    id: 'ledger-service',
    name: 'Ledger',
    teamId: 'TEAM-LEDGER',
    onEdgePath: false,
    description: null,
    active: true,
  },
  {
    id: 'kyc-service',
    name: 'KYC',
    teamId: 'TEAM-KYC',
    onEdgePath: true,
    description: null,
    active: true,
  },
  {
    id: 'fx-rates-service',
    name: 'FX Rates',
    teamId: 'TEAM-FX',
    onEdgePath: true,
    description: null,
    active: true,
  },
  {
    id: 'settlement-service',
    name: 'Settlement',
    teamId: 'TEAM-SETTLE',
    onEdgePath: false,
    description: null,
    active: true,
  },
  {
    id: 'fx-rates-cache',
    name: 'FX Cache',
    teamId: 'TEAM-FX',
    onEdgePath: false,
    description: null,
    active: true,
  },
  {
    id: 'notification-service',
    name: 'Notifications',
    teamId: 'TEAM-PAYMENTS',
    onEdgePath: false,
    description: null,
    active: true,
  },
];

/**
 * @returns {import('../../../src/application/ports/out/service-repository.js').ServiceRepository}
 */
export function createStaticServices() {
  return {
    async list() {
      return KNOWN_SERVICES;
    },
    async findById(id) {
      return KNOWN_SERVICES.find((s) => s.id === id) ?? null;
    },
    async save(s) {
      return s;
    },
    async listDependencies() {
      return [];
    },
  };
}

/**
 * Empty telemetry query ports (replay supplies observations explicitly).
 */
export function createNoopTelemetryQueries() {
  return {
    metricsQuery: {
      async query() {
        return { metricName: 'noop', samples: [] };
      },
    },
    logQuery: {
      async query() {
        return { entries: [] };
      },
    },
    traceQuery: {
      async query() {
        return { spans: [] };
      },
    },
    changeEvent: {
      async listChanges() {
        return [];
      },
    },
  };
}

/**
 * Build in-memory replay stack pointed at official fixtures root.
 */
export function createScenarioReplayStack() {
  const clock = createSystemClockAdapter();
  const evidence = createInMemoryEvidenceRepository();
  const telemetry = createInMemoryTelemetryRepository();
  const scenarioRuns = createInMemoryScenarioRunRepository();
  const services = createStaticServices();
  const queries = createNoopTelemetryQueries();

  const collectObservations = createCollectObservations({
    ...queries,
    evidence,
    telemetry,
    services,
    clock,
  });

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
    clock,
  });

  return {
    clock,
    evidence,
    telemetry,
    scenarioRuns,
    services,
    collectObservations,
    replayFixture,
    fixturesRoot: OFFICIAL_FIXTURES_ROOT,
  };
}

/**
 * Load expanded request observations for a scenario without persisting.
 * @param {string} scenarioCode
 */
export async function loadScenarioObservations(scenarioCode) {
  const located = await locateOfficialFixture({
    fixturesRoot: OFFICIAL_FIXTURES_ROOT,
    scenarioCode,
    artifact: 'requests',
  });
  if (!located.path) {
    return { missing: true, path: '', observations: [], meta: null };
  }
  const fixture = await loadCompactFixture(located.path);
  const known = new Set(KNOWN_SERVICES.map((s) => s.id));
  const observations = fixture.rows.map((row) => {
    const normalized = normalizeRequestObservation(row, { knownServiceIds: known });
    return {
      ...normalized,
      pod: row.pod != null ? String(row.pod) : undefined,
      journey: row.journey != null ? String(row.journey) : undefined,
    };
  });
  return {
    missing: false,
    path: located.path,
    observations,
    meta: {
      fixtureVersion: fixture.fixtureVersion,
      scenarioCode: fixture.scenarioCode,
      windowStart: fixture.windowStart,
      theme: fixture.raw?.theme ?? null,
      conditions: fixture.raw?.conditions ?? null,
    },
  };
}

/**
 * @param {string} scenarioCode
 * @param {string} artifact
 */
export async function loadScenarioJson(scenarioCode, artifact) {
  const filePath = path.join(
    OFFICIAL_FIXTURES_ROOT,
    'official',
    scenarioCode,
    `${artifact}.json`,
  );
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return { path: filePath, data: JSON.parse(raw) };
  } catch {
    return { path: filePath, data: null };
  }
}

/**
 * Map fixture change records into safety-chain recentChanges shape.
 * @param {any} changesDoc
 */
export function changesToRecentChanges(changesDoc) {
  const list = changesDoc?.changes ?? [];
  return list.map((c) => ({
    principalType: c.principalType,
    author: c.author,
    committedAt: c.committedAt,
    isEmergency: Boolean(c.isEmergency),
    emergencyRecordId: c.emergencyRecordId,
    objectId: c.objectId,
    fieldPath: c.fieldPath,
    gitOpsOwner: c.gitOpsOwner,
    controllerOwned: Boolean(c.controllerOwned),
    summary: c.summary,
    before: c.before,
    after: c.after,
    mechanism: c.mechanism,
  }));
}
