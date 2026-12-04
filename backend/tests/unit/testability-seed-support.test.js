import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createPgConfigChangeAdapter } from '../../src/infrastructure/change-events/pg-config-change.adapter.js';
import { createSimulatedClusterAdapter } from '../../src/infrastructure/remediation/simulated-cluster.adapter.js';
import { createProposeRemediation } from '../../src/application/use-cases/propose-remediation.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { createInMemoryRemediationRepository } from '../../src/infrastructure/database/in-memory-remediation-repository.js';
import { createInMemorySimulatedConfigRepository } from '../../src/infrastructure/database/in-memory-simulated-config-repository.js';
import { createInMemoryAttributionRepository } from '../../src/infrastructure/database/in-memory-attribution-repository.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';

/** Fake pg pool returning canned rows per query and recording calls. */
function fakePool({ revisions = [], controllers = [] } = {}) {
  const calls = [];
  return {
    calls,
    async query(text, params) {
      calls.push({ text, params });
      if (text.includes('ops.config_revisions')) return { rows: revisions };
      if (text.includes('ops.controller_states')) return { rows: controllers };
      return { rows: [] };
    },
  };
}

describe('pg config change adapter (DB-backed ChangeEvent port)', () => {
  const window = { service: 'payments-api', from: '2026-01-01T00:00:00Z', to: '2026-01-01T01:00:00Z' };

  it('returns nothing and issues no query when neither runId nor incidentId scopes the call', async () => {
    const pool = fakePool({ revisions: [{ id: 'x' }] });
    const adapter = createPgConfigChangeAdapter({ pool });
    expect(await adapter.listChanges(window)).toEqual([]);
    expect(pool.calls).toHaveLength(0);
  });

  it('scopes every query to the run and never returns without a pool', async () => {
    const pool = fakePool();
    const adapter = createPgConfigChangeAdapter({ pool });
    const runId = randomUUID();
    await adapter.listChanges({ ...window, runId });
    expect(pool.calls).toHaveLength(2);
    for (const call of pool.calls) {
      expect(call.params).toContain(runId);
      expect(call.text).toMatch(/x\.run_id = \$\d::uuid/);
    }
    expect(await createPgConfigChangeAdapter({ pool: null }).listChanges({ ...window, runId })).toEqual([]);
  });

  it('maps a human revision to a safety-chain compatible record', async () => {
    const pool = fakePool({
      revisions: [
        {
          id: 'rev-1', evidence_id: 'ev-1', field_path: 'spec.image', previous_value: 'a:1', current_value: 'a:2',
          commit_sha: 'abc', author: 'alice', principal_type: 'HUMAN', merger: null,
          committed_at: '2026-01-01T00:30:00Z', message: 'bump', is_emergency: false, emergency_record_id: null,
          object_kind: 'Deployment', object_name: 'payments-api', service_id: 'payments-api',
        },
      ],
    });
    const [record] = await createPgConfigChangeAdapter({ pool }).listChanges({ ...window, incidentId: randomUUID() });
    expect(record).toMatchObject({
      id: 'rev-1', type: 'GIT_COMMIT', principalType: 'HUMAN', commitSha: 'abc', author: 'alice',
      diff: { 'spec.image': { previous: 'a:1', current: 'a:2' } },
    });
    expect(record.timestamp).toBe('2026-01-01T00:30:00.000Z');
  });

  it('flags a self-healing controller as controller-owned (ownership, not a human)', async () => {
    const pool = fakePool({
      controllers: [
        {
          id: 'c1', evidence_id: 'ev-c', controller: 'flux-ledger', self_heal: true, sync_allowed: false,
          observed_at: '2026-01-01T00:10:00Z', object_kind: 'Deployment', object_name: 'ledger-service',
          service_id: 'ledger-service',
        },
      ],
    });
    const [record] = await createPgConfigChangeAdapter({ pool }).listChanges({
      ...window, service: 'ledger-service', runId: randomUUID(),
    });
    expect(record).toMatchObject({ type: 'CONTROLLER', controllerOwned: true, gitOpsOwner: 'flux-ledger', principalType: 'CONTROLLER' });
  });
});

describe('simulated cluster adapter: ESCALATE hand-off', () => {
  it('records an escalation without mutating configuration or requiring an object', async () => {
    const simulatedConfig = createInMemorySimulatedConfigRepository();
    const adapter = createSimulatedClusterAdapter({ simulatedConfig });
    const result = await adapter.execute({
      actionId: randomUUID(), commandId: randomUUID(), type: 'ESCALATE', params: {},
      actionDigest: 'd', idempotencyKey: 'k', runId: randomUUID(), targetObjectId: null, target: 'oncall',
    });
    expect(result.status).toBe('executed');
    expect(result.details.mutated).toBe(false);
    expect(await simulatedConfig.listByRun(result.actionId)).toEqual([]);
  });
});

describe('propose remediation binds actions to a managed config object', () => {
  async function propose(configObjects) {
    const clock = createSystemClockAdapter();
    const incidents = createInMemoryIncidentRepository();
    const attributions = createInMemoryAttributionRepository();
    const remediation = createInMemoryRemediationRepository();
    const now = clock.nowIso();
    const incident = await incidents.save({
      id: randomUUID(), runId: randomUUID(), serviceId: 'payments-api', summary: 's', fingerprint: 'fp',
      category: 'INTERNAL_SYSTEM_ERROR', severity: 'SEV-2', severityReason: 'r', status: 'ATTRIBUTED',
      decisionStatus: 'PENDING', recurrenceOf: null, detectedAt: now, updatedAt: now, statusEnteredAt: now, version: 1,
    });
    await attributions.save({
      id: randomUUID(), runId: incident.runId, incidentId: incident.id, analysisId: null, revisionId: randomUUID(),
      causeType: 'CONFIGURATION', status: 'PROPOSED', causalServiceId: 'payments-api', causalComponent: 'Deployment',
      explanation: 'e', ruledOut: [], missingEvidence: [], reviewerId: null, reviewedAt: null, reviewNote: null,
    });
    const useCase = createProposeRemediation({
      incidents, remediation, attributions, configObjects, clock, reasoning: null,
    });
    return useCase({ incidentId: incident.id, useLlm: false });
  }

  it('sets targetObjectId from the preferred object kind for the target service', async () => {
    const deploymentId = randomUUID();
    const configObjects = {
      async listByService(serviceId) {
        expect(serviceId).toBe('payments-api');
        return [
          { id: randomUUID(), kind: 'Service', name: 'payments-api', serviceId },
          { id: deploymentId, kind: 'Deployment', name: 'payments-api', serviceId },
        ];
      },
    };
    const result = await propose(configObjects);
    const rollback = result.actions.find((a) => a.ladder === 'ROLL_BACK');
    expect(rollback.targetObjectId).toBe(deploymentId);
  });

  it('leaves targetObjectId null (never invented) when no object is known', async () => {
    const result = await propose({ async listByService() { return []; } });
    expect(result.actions.every((a) => a.targetObjectId == null)).toBe(true);
  });
});
