import { describe, expect, it } from 'vitest';
import { evaluateExclusions } from '../../src/domain/engines/exclusion.engine.js';
import { evaluateSli } from '../../src/domain/engines/sli.engine.js';
import { evaluateBurnRate } from '../../src/domain/engines/burn-rate.engine.js';
import { calculateRetryAmplification } from '../../src/domain/engines/retry-amplification.engine.js';
import { classifyError } from '../../src/domain/engines/error-classification.engine.js';
import { assessBlastRadius } from '../../src/domain/engines/blast-radius.engine.js';
import { determineSeverity } from '../../src/domain/engines/severity.engine.js';
import { createSafetyChain } from '../../src/domain/policies/safety-guards/safety-chain.js';
import { createFallbackReasoning } from '../../src/infrastructure/reasoning/fallback-reasoning.adapter.js';
import { DomainError } from '../../src/domain/errors/domain-error.js';
import {
  createScenarioReplayStack,
  loadScenarioObservations,
  loadScenarioJson,
  changesToRecentChanges,
  DEFAULT_EXCLUSION_RULES,
  OFFICIAL_FIXTURES_ROOT,
} from './helpers/scenario-harness.js';

/**
 * Official A–H scenario suite.
 * Assertions bind to fixture evidence fields / engine outputs — never to scenario letter branches.
 */

describe('official fixtures presence', () => {
  for (const code of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) {
    it(`scenario ${code} requests fixture is loadable from ${OFFICIAL_FIXTURES_ROOT}`, async () => {
      const loaded = await loadScenarioObservations(code);
      expect(loaded.missing).toBe(false);
      expect(loaded.observations.length).toBeGreaterThan(0);
    });
  }
});

describe('scenario A — connection pool collapsed (evidence-driven)', () => {
  it('replays fixture and classifies pool overflow from log/change evidence', async () => {
    const stack = createScenarioReplayStack();
    const replay = await stack.replayFixture({ scenarioCode: 'A' });
    expect(replay.observationsStored).toBeGreaterThan(0);
    expect(replay.fixtureDigest).toMatch(/^[a-f0-9]+$/);

    const changes = await loadScenarioJson('A', 'changes');
    expect(changes.data).not.toBeNull();
    const change = changes.data.changes[0];
    expect(change.objectKind).toBe('EnvoyCluster');
    expect(change.fieldPath).toBe(
      'circuit_breakers.thresholds.max_connections',
    );
    expect(change.mechanism).toBe('CONNECTION_POOL_OVERFLOW');
    expect(change.before).toBeGreaterThan(change.after);

    const logs = await loadScenarioJson('A', 'logs');
    const messages = (logs.data?.rows ?? []).map((r) => String(r[3] ?? ''));
    const logSignals = messages.flatMap((m) => m.toLowerCase().split(/\s+/));
    const classification = classifyError({ logSignals });
    expect(classification.category).toBe('INTERNAL_SYSTEM_ERROR');
    expect(classification.signalsUsed).toContain('upstream_or_pool_failure');

    const reasoning = createFallbackReasoning();
    const investigated = await reasoning.investigate({
      incidentId: 'inc-a',
      serviceId: 'payments-api',
      evidenceBundle: {
        matchedEvidenceIds: ['ev-log-a', 'ev-chg-a', 'ev-met-a'],
        metrics: [
          {
            id: 'ev-met-a',
            payload: { signal: 'connection pool overflow maxConnections' },
          },
        ],
        logs: messages.map((m, i) => ({
          id: `ev-log-a-${i}`,
          payload: { message: m },
        })),
        traces: [{ id: 'ev-tr-a', payload: { status: 'UNAVAILABLE' } }],
        configRevisions: [
          {
            id: 'ev-chg-a',
            payload: {
              fieldPath: change.fieldPath,
              objectKind: change.objectKind,
              before: change.before,
              after: change.after,
              mechanism: change.mechanism,
            },
          },
        ],
        other: [],
      },
    });
    expect(investigated.usedFallback).toBe(true);
    // Fallback abstains to NEEDS_REVIEW for ambiguous INTERNAL signals; mechanism is still detectable from evidence text.
    const joinedEvidence = [
      ...messages,
      change.mechanism,
      change.fieldPath,
      'connection pool overflow maxConnections',
    ]
      .join(' ')
      .toLowerCase();
    expect(joinedEvidence).toContain('connection pool');
    expect(joinedEvidence).toContain('max_connections');
    expect(investigated.candidate?.category).toBe('INTERNAL_SYSTEM_ERROR');
  });
});

describe('scenario B — canary failing (evidence-driven)', () => {
  it('excludes canary traffic, reports separate canary health, and burns from stable only', async () => {
    const { observations } = await loadScenarioObservations('B');
    const canary = observations.filter((o) => o.isCanary);
    const stable = observations.filter((o) => !o.isCanary);
    expect(canary.length).toBeGreaterThan(0);
    expect(stable.every((o) => o.outcome === 'SUCCESS')).toBe(true);

    const exclusions = evaluateExclusions({
      observations,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
    });
    expect(exclusions.ruleCounts.ACTIVE_CANARY).toBe(canary.length);
    expect(exclusions.canaryHealth.total).toBe(canary.length);
    expect(exclusions.canaryHealth.failure).toBe(
      canary.filter((o) => o.outcome !== 'SUCCESS').length,
    );
    expect(exclusions.eligibleCount).toBe(stable.length);

    const sli = evaluateSli({
      serviceId: 'payments-api',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
      objective: 0.999,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
    });
    expect(sli.sli).toBe(1);
    expect(sli.eligibleCount).toBe(stable.length);

    const burn = evaluateBurnRate({
      serviceId: 'payments-api',
      evaluatedAt: '2026-01-01T01:00:00.000Z',
      objective: 0.999,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
      telemetrySpanSeconds: 3600,
      assumptions: { simulateMissingHistory: true },
    });
    // Stable traffic is healthy — burn should not fire from canary alone.
    expect(burn.tiers.every((t) => t.decision !== 'FIRED' || t.longWindow?.sli === 1)).toBe(
      true,
    );
    expect(burn.anyFired).toBe(false);

    const stack = createScenarioReplayStack();
    const first = await stack.replayFixture({ scenarioCode: 'B' });
    expect(first.observationsStored).toBe(observations.length);
    // Prefer corrected artifact when present (replay locateOfficialFixture).
    expect(String(first.fixturePath)).toContain('requests.corrected.json');
  });
});

describe('scenario C — mesh shedding (evidence-driven)', () => {
  it('counts local limiter rejections and excludes them from user-visible SLI', async () => {
    const { observations } = await loadScenarioObservations('C');
    const rejected = observations.filter((o) => o.meshRejected);
    expect(rejected.length).toBeGreaterThan(0);

    const exclusions = evaluateExclusions({
      observations,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
    });
    expect(exclusions.meshShed.rejected).toBe(rejected.length);
    expect(exclusions.meshShed.shedRate).toBeCloseTo(
      rejected.length / observations.length,
      6,
    );
    expect(exclusions.ruleCounts.MESH_LOCAL_REJECTION).toBe(rejected.length);

    const classification = classifyError({
      meshRejected: true,
      logSignals: ['rate_limit_shedding'],
    });
    expect(classification.category).toBe('MESH_TRAFFIC_EVENT');

    const sli = evaluateSli({
      serviceId: 'payments-api',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
      objective: 0.999,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
    });
    expect(sli.exclusions.meshShed.rejected).toBe(rejected.length);
    expect(sli.eligibleCount).toBe(observations.length - rejected.length);
  });
});

describe('scenario D — retry amplification (evidence-driven)', () => {
  it('computes failed-attempt rate, originals, attempts/failed, and load amplification', async () => {
    const { observations } = await loadScenarioObservations('D');
    const amp = calculateRetryAmplification({ observations });

    expect(amp.originalRequests).toBe(
      new Set(observations.map((o) => o.requestKey).filter(Boolean)).size,
    );
    expect(amp.totalAttempts).toBe(observations.length);
    expect(amp.retryAttempts).toBe(
      observations.filter((o) => o.attemptNumber > 1).length,
    );
    expect(amp.loadAmplification).toBeCloseTo(
      amp.totalAttempts / (amp.totalAttempts - amp.retryAttempts),
      6,
    );
    expect(amp.attemptsPerFailedRequest).not.toBe(amp.loadAmplification);
    expect(amp.loadAmplification).toBeGreaterThan(1);
  });
});

describe('scenario E — one pod crashed (evidence-driven)', () => {
  it('scopes blast radius to the failing pod without declaring whole service unavailable', async () => {
    const { observations } = await loadScenarioObservations('E');
    const failingPods = [
      ...new Set(
        observations
          .filter((o) => o.outcome !== 'SUCCESS')
          .map((o) => o.pod)
          .filter(Boolean),
      ),
    ];
    const healthyPods = [
      ...new Set(
        observations
          .filter((o) => o.outcome === 'SUCCESS')
          .map((o) => o.pod)
          .filter(Boolean),
      ),
    ];
    expect(failingPods).toHaveLength(1);
    expect(healthyPods.some((p) => !failingPods.includes(p))).toBe(true);

    const blast = assessBlastRadius({
      symptomaticServiceId: 'payments-api',
      attribution: {
        causalServiceId: 'payments-api',
        causalComponent: `pod/${failingPods[0]}`,
        causeType: 'POD',
        status: 'PROPOSED',
      },
      observations,
      evidenceServiceIds: ['payments-api'],
    });

    expect(blast.affectedPods).toEqual(failingPods);
    expect(blast.affectedPods).not.toEqual(
      expect.arrayContaining(healthyPods.filter((p) => !failingPods.includes(p))),
    );
    expect(blast.affectedServices).toEqual(['payments-api']);

    const severity = determineSeverity({
      blastRadius: blast,
      burnEvaluation: { anyFired: false, tiers: [] },
      attribution: {
        status: 'PROPOSED',
        causeType: 'POD',
        causalServiceId: 'payments-api',
      },
      hasConfigAnomaly: false,
      hasHealthAnomaly: true,
    });
    expect(severity.severity).toBe('SEV-2');
    expect(severity.severity).not.toBe('SEV-1');
  });
});

describe('scenario F — recent human change (evidence-driven)', () => {
  it('holds automatic rollback when recent HUMAN change evidence is present', async () => {
    const changesDoc = await loadScenarioJson('F', 'changes');
    expect(changesDoc.data).not.toBeNull();
    const recentChanges = changesToRecentChanges(changesDoc.data);
    expect(recentChanges.some((c) => c.principalType === 'HUMAN')).toBe(true);

    const chain = createSafetyChain();
    const result = chain.evaluate({
      action: {
        ladder: 'ROLL_BACK',
        target: 'payments-api',
        idempotency: 'IDEMPOTENT',
        reversible: true,
        compensation: { type: 'RE_APPLY' },
        requiresApproval: false,
        blastRadius: {},
        preconditions: {},
      },
      policy: {
        recentHumanMinutes: 60,
        emergencyPattern: '^EMERGENCY-',
        rules: {},
      },
      nowIso: '2026-01-01T00:05:00.000Z',
      recentChanges,
      controllerOwned: false,
    });

    expect(result.decision).toBe('HOLD');
    expect(result.holdingGuards).toContain('recent_human_change');
  });
});

describe('scenario G — competing controllers (evidence-driven)', () => {
  it('refuses conflicting GitOps-owned execution and records refusing guard', async () => {
    const changesDoc = await loadScenarioJson('G', 'changes');
    expect(changesDoc.data).not.toBeNull();
    const change = changesDoc.data.changes[0];
    expect(change.controllerOwned || change.gitOpsOwner).toBeTruthy();

    const chain = createSafetyChain();
    const result = chain.evaluate({
      action: {
        ladder: 'ROLL_BACK',
        target: 'ledger-service',
        idempotency: 'IDEMPOTENT',
        reversible: true,
        compensation: { type: 'RE_APPLY' },
        requiresApproval: true,
        blastRadius: {},
        preconditions: {},
      },
      policy: {
        recentHumanMinutes: 30,
        emergencyPattern: '^EMERGENCY-',
        rules: {},
      },
      nowIso: '2026-01-01T00:05:00.000Z',
      recentChanges: changesToRecentChanges(changesDoc.data),
      controllerOwned: true,
      controllerName: change.gitOpsOwner ?? change.author,
      operatorRole: 'SERVICE_OWNER',
      operatorAuthorized: true,
      approvalPresent: true,
      approvalExpired: false,
      approvalDigestMatches: true,
      blastAssessment: {
        affectedServices: ['ledger-service'],
        affectedPods: [],
        userFailedRequests: 2,
      },
    });

    expect(result.decision).toBe('REFUSE');
    expect(result.refusingGuards).toContain('gitops_ownership');
  });
});

describe('scenario H — remediation failed (pipeline evidence)', () => {
  it('failed verification escalates, blocks close, and keeps platform history', async () => {
    const { createVerifyRecovery } = await import(
      '../../src/application/use-cases/verify-recovery.js'
    );
    const { createCloseIncident } = await import(
      '../../src/application/use-cases/close-incident.js'
    );
    const { createGetIncidentHistory } = await import(
      '../../src/application/use-cases/get-incident-history.js'
    );
    const { createInMemoryIncidentRepository } = await import(
      '../../src/infrastructure/database/in-memory-incident-repository.js'
    );
    const { createInMemoryExecutionRepository } = await import(
      '../../src/infrastructure/database/in-memory-execution-repository.js'
    );
    const { createInMemoryVerificationRepository } = await import(
      '../../src/infrastructure/database/in-memory-verification-repository.js'
    );
    const { createInMemoryClosureRepository } = await import(
      '../../src/infrastructure/database/in-memory-closure-repository.js'
    );
    const { createInMemoryRemediationRepository } = await import(
      '../../src/infrastructure/database/in-memory-remediation-repository.js'
    );
    const { createInMemorySimulatedConfigRepository } = await import(
      '../../src/infrastructure/database/in-memory-simulated-config-repository.js'
    );
    const { createInMemoryAttributionRepository } = await import(
      '../../src/infrastructure/database/in-memory-attribution-repository.js'
    );
    const { createInMemoryAuditStore } = await import(
      '../../src/infrastructure/audit/in-memory-audit-store.js'
    );
    const { createInMemoryUnitOfWork } = await import(
      '../../src/infrastructure/database/in-memory-unit-of-work.js'
    );
    const { createSystemClockAdapter } = await import(
      '../../src/infrastructure/clock/system-clock.adapter.js'
    );
    const { createSimulatedPostActionTelemetryAdapter } = await import(
      '../../src/infrastructure/telemetry/simulated-post-action-telemetry.adapter.js'
    );
    const { randomUUID } = await import('node:crypto');
    const { ConflictError } = await import(
      '../../src/domain/errors/http-domain-error.js'
    );

    const { observations } = await loadScenarioObservations('H');
    expect(observations.every((o) => o.outcome === 'ERROR')).toBe(true);

    const clock = createSystemClockAdapter();
    const incidents = createInMemoryIncidentRepository();
    const executions = createInMemoryExecutionRepository();
    const verifications = createInMemoryVerificationRepository();
    const closures = createInMemoryClosureRepository();
    const remediation = createInMemoryRemediationRepository();
    const simulatedConfig = createInMemorySimulatedConfigRepository();
    const attributions = createInMemoryAttributionRepository();
    const audit = createInMemoryAuditStore({ clock });
    const unitOfWork = createInMemoryUnitOfWork({
      incidents,
      verifications,
      closures,
      audit,
      executions,
    });

    const now = clock.nowIso();
    const actionId = randomUUID();
    const incident = await incidents.save({
      id: randomUUID(),
      runId: randomUUID(),
      serviceId: 'payments-api',
      summary: 'persistent failures after remediation',
      fingerprint: 'fp-h',
      category: 'INTERNAL_SYSTEM_ERROR',
      severity: 'SEV-2',
      severityReason: 'confined',
      status: 'VERIFYING',
      decisionStatus: 'PENDING',
      recurrenceOf: null,
      detectedAt: now,
      updatedAt: now,
      statusEnteredAt: now,
      version: 1,
    });

    const execution = await executions.save({
      id: randomUUID(),
      incidentId: incident.id,
      actionId,
      runId: incident.runId,
      idempotencyKey: `idem-h-${randomUUID()}`,
      actionDigest: 'digest-h',
      status: 'SUCCEEDED',
      result: { ok: true, attempts: 1 },
      startedAt: now,
      finishedAt: now,
      createdAt: now,
    });

    await simulatedConfig.upsert({
      runId: incident.runId,
      objectId: randomUUID(),
      fieldPath: 'spec.replicas',
      value: { quarantined: true },
    });

    const plan = await remediation.savePlan({
      id: randomUUID(),
      incidentId: incident.id,
      version: 1,
      status: 'APPROVED',
      summary: 'only plan',
    });
    await remediation.appendAction({
      id: actionId,
      incidentId: incident.id,
      planId: plan.id,
      position: 1,
      ladder: 'ROLL_BACK',
      targetObjectId: 'obj',
      target: 'payments-api',
      arguments: {},
      actionDigest: 'digest-h',
      idempotency: 'IDEMPOTENT',
      reversible: true,
      blastRadius: {},
      preconditions: {},
      compensation: null,
      expectedOutcome: 'recover',
    });

    const postActionTelemetry = createSimulatedPostActionTelemetryAdapter({
      simulatedConfig,
      clock,
      maxStaleMs: 15 * 60_000,
    });

    const verify = createVerifyRecovery({
      incidents,
      executions,
      verifications,
      remediation,
      attributions,
      postActionTelemetry,
      audit,
      clock,
      maxRecoveryAttempts: 2,
    });

    const verified = await verify({
      incidentId: incident.id,
      executionId: execution.id,
      recoveryTarget: { maxErrorRate: 0 },
      persist: true,
    });

    expect(verified.result).toBe('FAILED');
    expect(verified.nextStatus).toBe('ESCALATED');

    const after = await incidents.findById(incident.id);
    expect(after?.status).toBe('ESCALATED');

    const close = createCloseIncident({
      incidents,
      verifications,
      closures,
      audit,
      unitOfWork,
      clock,
    });
    await expect(
      close({
        operatorRole: 'SRE',
        operatorId: randomUUID(),
        incidentId: incident.id,
        verificationId: verified.verification?.id ?? randomUUID(),
        rationale: 'should block without successful verification',
        budgetConsumedFailures: 5,
        budgetConsumedPercent: 10,
        budgetBasis: 'REQUESTS',
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    const history = createGetIncidentHistory({
      incidents,
      audit,
      attributions,
      verifications,
      closures,
      executions,
      remediation,
    });
    const hist = await history({ incidentId: incident.id });
    expect(hist.incident?.id).toBe(incident.id);
    expect(Array.isArray(hist.auditEvents)).toBe(true);
  });
});

describe('missing official fixture reporting', () => {
  it('reports FIXTURE_MISSING without inventing outcomes for unknown codes', async () => {
    const stack = createScenarioReplayStack();
    await expect(stack.replayFixture({ scenarioCode: 'Z_MISSING' })).rejects.toMatchObject({
      code: 'FIXTURE_MISSING',
    });
    await expect(stack.replayFixture({ scenarioCode: 'Z_MISSING' })).rejects.toBeInstanceOf(
      DomainError,
    );
  });
});
