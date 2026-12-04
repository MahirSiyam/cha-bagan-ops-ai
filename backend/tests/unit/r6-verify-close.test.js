import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createVerifyRecovery } from '../../src/application/use-cases/verify-recovery.js';
import { createCloseIncident } from '../../src/application/use-cases/close-incident.js';
import { createReopenIncident } from '../../src/application/use-cases/reopen-incident.js';
import { createGetIncidentHistory } from '../../src/application/use-cases/get-incident-history.js';
import { createListIncidents } from '../../src/application/use-cases/list-incidents.js';
import { createRunIncidentPipeline } from '../../src/application/use-cases/run-incident-pipeline.js';
import { createIncidentTransitionService } from '../../src/application/services/incident-transition.service.js';
import { createSimulatedPostActionTelemetryAdapter } from '../../src/infrastructure/telemetry/simulated-post-action-telemetry.adapter.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { createInMemoryExecutionRepository } from '../../src/infrastructure/database/in-memory-execution-repository.js';
import { createInMemoryVerificationRepository } from '../../src/infrastructure/database/in-memory-verification-repository.js';
import { createInMemoryClosureRepository } from '../../src/infrastructure/database/in-memory-closure-repository.js';
import { createInMemoryRemediationRepository } from '../../src/infrastructure/database/in-memory-remediation-repository.js';
import { createInMemorySimulatedConfigRepository } from '../../src/infrastructure/database/in-memory-simulated-config-repository.js';
import { createInMemoryAttributionRepository } from '../../src/infrastructure/database/in-memory-attribution-repository.js';
import { createInMemoryAuditStore } from '../../src/infrastructure/audit/in-memory-audit-store.js';
import { createInMemoryUnitOfWork } from '../../src/infrastructure/database/in-memory-unit-of-work.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';
import { ConflictError, ForbiddenError } from '../../src/domain/errors/http-domain-error.js';

const OPERATOR = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
const RUN_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

async function seedVerifyingFixture(overrides = {}) {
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
  const incident = await incidents.save({
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    runId: RUN_ID,
    serviceId: overrides.serviceId ?? 'payments-api',
    summary: 'r6',
    fingerprint: 'fp-r6',
    category: 'INTERNAL_SYSTEM_ERROR',
    severity: 'SEV-2',
    severityReason: 'confined',
    status: overrides.status ?? 'VERIFYING',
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
    actionId: overrides.actionId ?? randomUUID(),
    runId: RUN_ID,
    idempotencyKey: `idem-${randomUUID()}`,
    actionDigest: 'digest',
    status: overrides.executionStatus ?? 'SUCCEEDED',
    result: { ok: true },
    startedAt: now,
    finishedAt: now,
    createdAt: now,
  });

  if (overrides.healthyConfig !== false) {
    await simulatedConfig.upsert({
      runId: RUN_ID,
      objectId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      fieldPath: 'spec.replicas',
      value: { applied: true, revision: 'r2', quarantined: false },
    });
  } else if (overrides.quarantinedConfig) {
    await simulatedConfig.upsert({
      runId: RUN_ID,
      objectId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      fieldPath: 'spec.replicas',
      value: { quarantined: true },
    });
  }

  if (overrides.withAttribution) {
    await attributions.save({
      incidentId: incident.id,
      status: 'CONFIRMED',
      causeType: overrides.causeType ?? 'POD',
      causalServiceId: overrides.causalServiceId ?? incident.serviceId,
      confidence: 0.9,
      rationale: 'test',
    });
  }

  const postActionTelemetry =
    overrides.postActionTelemetry ??
    createSimulatedPostActionTelemetryAdapter({
      simulatedConfig,
      clock,
      maxStaleMs: 15 * 60_000,
    });

  const verifyRecovery = createVerifyRecovery({
    incidents,
    executions,
    verifications,
    attributions,
    remediation,
    postActionTelemetry,
    audit,
    clock,
    maxRecoveryAttempts: overrides.maxRecoveryAttempts ?? 3,
    verificationWindowSeconds: 900,
  });

  const closeIncident = createCloseIncident({
    incidents,
    verifications,
    closures,
    audit,
    unitOfWork,
    clock,
    maxVerificationAgeMs: 30 * 60_000,
  });

  const reopenIncident = createReopenIncident({
    incidents,
    closures,
    verifications,
    audit,
    clock,
  });

  const getIncidentHistory = createGetIncidentHistory({
    incidents,
    verifications,
    closures,
    executions,
    attributions,
    remediation,
    audit,
  });

  return {
    clock,
    incidents,
    executions,
    verifications,
    closures,
    remediation,
    simulatedConfig,
    attributions,
    audit,
    incident,
    execution,
    verifyRecovery,
    closeIncident,
    reopenIncident,
    getIncidentHistory,
    listIncidents: createListIncidents({ incidents }),
    transitions: createIncidentTransitionService({ incidents, audit, clock }),
  };
}

describe('R6 verify recovery / close / reopen', () => {
  it('verifies successful recovery from simulated post-action state (not scenario id)', async () => {
    const ctx = await seedVerifyingFixture({ withAttribution: true, causeType: 'POD' });
    const result = await ctx.verifyRecovery({
      incidentId: ctx.incident.id,
      executionId: ctx.execution.id,
      recoveryTarget: { maxErrorRate: 0, minSli: 1 },
    });

    expect(result.result).toBe('PASSED');
    expect(result.actionExecutionSuccess).toBe(true);
    expect(result.causeRemoved).toBe(true);
    expect(result.symptomResolved).toBe(true);
    expect(result.recoveryVerified).toBe(true);
    expect(result.telemetrySource).toMatch(/simulated/);
    expect(result.verification?.result).toBe('PASSED');

    const incident = await ctx.incidents.findById(ctx.incident.id);
    expect(incident?.status).toBe('VERIFYING');
  });

  it('records INSUFFICIENT_DATA when post-action telemetry is unavailable', async () => {
    const ctx = await seedVerifyingFixture({
      healthyConfig: false,
      postActionTelemetry: {
        async query() {
          return {
            available: false,
            stale: false,
            observations: [],
            simulatedConfigSnapshot: null,
            source: 'none',
          };
        },
      },
    });

    const result = await ctx.verifyRecovery({
      incidentId: ctx.incident.id,
      executionId: ctx.execution.id,
    });
    expect(result.result).toBe('INSUFFICIENT_DATA');
    expect(result.recoveryVerified).toBe(false);
    const incident = await ctx.incidents.findById(ctx.incident.id);
    expect(incident?.status).toBe('VERIFYING');
  });

  it('keeps incident open and escalates after failed recovery without alternate plan', async () => {
    const actionId = randomUUID();
    const ctx = await seedVerifyingFixture({
      actionId,
      quarantinedConfig: true,
      healthyConfig: false,
      maxRecoveryAttempts: 2,
    });

    const plan = await ctx.remediation.savePlan({
      id: randomUUID(),
      incidentId: ctx.incident.id,
      version: 1,
      status: 'APPROVED',
      summary: 'only plan',
    });
    await ctx.remediation.appendAction({
      id: actionId,
      incidentId: ctx.incident.id,
      planId: plan.id,
      position: 1,
      ladder: 'ROLL_BACK',
      targetObjectId: 'obj',
      target: 'payments-api',
      arguments: {},
      actionDigest: 'd1',
      idempotency: 'IDEMPOTENT',
      reversible: true,
      blastRadius: {},
      preconditions: {},
      compensation: null,
      expectedOutcome: 'x',
    });

    const first = await ctx.verifyRecovery({
      incidentId: ctx.incident.id,
      executionId: ctx.execution.id,
      recoveryTarget: { maxErrorRate: 0 },
    });
    expect(first.result).toBe('FAILED');
    expect(first.nextStatus).toBe('ESCALATED');

    const incident = await ctx.incidents.findById(ctx.incident.id);
    expect(incident?.status).toBe('ESCALATED');
    expect(incident?.status).not.toBe('RESOLVED');
  });

  it('returns to PLANNING when another justified recovery action exists', async () => {
    const failedActionId = randomUUID();
    const altActionId = randomUUID();
    const ctx = await seedVerifyingFixture({
      actionId: failedActionId,
      quarantinedConfig: true,
      healthyConfig: false,
      maxRecoveryAttempts: 5,
    });

    const plan = await ctx.remediation.savePlan({
      id: randomUUID(),
      incidentId: ctx.incident.id,
      version: 1,
      status: 'PROPOSED',
      summary: 'ladder',
    });
    await ctx.remediation.appendAction({
      id: failedActionId,
      incidentId: ctx.incident.id,
      planId: plan.id,
      position: 1,
      ladder: 'RETRY_BACKOFF',
      targetObjectId: 'obj',
      target: 'payments-api',
      arguments: {},
      actionDigest: 'd1',
      idempotency: 'IDEMPOTENT',
      reversible: true,
      blastRadius: {},
      preconditions: {},
      compensation: null,
      expectedOutcome: 'x',
    });
    await ctx.remediation.appendAction({
      id: altActionId,
      incidentId: ctx.incident.id,
      planId: plan.id,
      position: 2,
      ladder: 'ROLL_BACK',
      targetObjectId: 'obj',
      target: 'payments-api',
      arguments: { desiredValue: 1 },
      actionDigest: 'd2',
      idempotency: 'IDEMPOTENT',
      reversible: true,
      blastRadius: {},
      preconditions: {},
      compensation: null,
      expectedOutcome: 'y',
    });

    const result = await ctx.verifyRecovery({
      incidentId: ctx.incident.id,
      executionId: ctx.execution.id,
      recoveryTarget: { maxErrorRate: 0 },
    });
    expect(result.result).toBe('FAILED');
    expect(result.nextStatus).toBe('PLANNING');
    const incident = await ctx.incidents.findById(ctx.incident.id);
    expect(incident?.status).toBe('PLANNING');
  });

  it('prevents premature closure without VERIFYING + fresh PASSED verification', async () => {
    const ctx = await seedVerifyingFixture({ status: 'EXECUTING' });
    await expect(
      ctx.closeIncident({
        operatorRole: 'SRE',
        operatorId: OPERATOR,
        incidentId: ctx.incident.id,
        verificationId: randomUUID(),
        rationale: 'looks fine',
        budgetConsumedFailures: 10,
        budgetBasis: 'ESTIMATED',
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    const verifying = await seedVerifyingFixture();
    await expect(
      verifying.closeIncident({
        operatorRole: 'SRE',
        operatorId: OPERATOR,
        incidentId: verifying.incident.id,
        verificationId: randomUUID(),
        rationale: 'no verification',
        budgetConsumedFailures: 1,
        budgetBasis: 'MEASURED',
      }),
    ).rejects.toBeInstanceOf(Error);

    await expect(
      verifying.closeIncident({
        operatorRole: 'SRE',
        operatorId: OPERATOR,
        incidentId: verifying.incident.id,
        verificationId: randomUUID(),
        rationale: '',
        budgetConsumedFailures: 1,
        budgetBasis: 'MEASURED',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('human closure writes closure + RESOLVED + audit in one transaction path', async () => {
    const ctx = await seedVerifyingFixture({ withAttribution: true, causeType: 'POD' });
    const verified = await ctx.verifyRecovery({
      incidentId: ctx.incident.id,
      executionId: ctx.execution.id,
      recoveryTarget: { maxErrorRate: 0, minSli: 1 },
    });
    expect(verified.verification?.id).toBeTruthy();

    const closed = await ctx.closeIncident({
      operatorRole: 'SRE',
      operatorId: OPERATOR,
      incidentId: ctx.incident.id,
      verificationId: verified.verification.id,
      rationale: 'Budget impact noted; symptom cleared after quarantine lift',
      budgetConsumedFailures: 42,
      budgetConsumedPercent: 12.5,
      budgetBasis: 'MEASURED',
    });

    expect(closed.incident.status).toBe('RESOLVED');
    expect(closed.incident.decisionStatus).toBe('CONFIRMED');
    expect(closed.closure.budgetConsumedFailures).toBe(42);

    const history = await ctx.getIncidentHistory({ incidentId: ctx.incident.id });
    expect(history.closures).toHaveLength(1);
    expect(history.verifications.some((v) => v.result === 'PASSED')).toBe(true);
    expect(history.readableWhenMonitoredServiceDown).toBe(true);
  });

  it('reopening preserves closures/verifications and can link a recurrence incident', async () => {
    const ctx = await seedVerifyingFixture({ withAttribution: true, causeType: 'POD' });
    const verified = await ctx.verifyRecovery({
      incidentId: ctx.incident.id,
      executionId: ctx.execution.id,
      recoveryTarget: { maxErrorRate: 0, minSli: 1 },
    });
    await ctx.closeIncident({
      operatorRole: 'SRE',
      operatorId: OPERATOR,
      incidentId: ctx.incident.id,
      verificationId: verified.verification.id,
      rationale: 'closed after recovery',
      budgetConsumedFailures: 5,
      budgetBasis: 'ESTIMATED',
    });

    const reopened = await ctx.reopenIncident({
      operatorRole: 'SRE',
      operatorId: OPERATOR,
      incidentId: ctx.incident.id,
      rationale: 'Symptom recurred after deploy',
      createLinkedIncident: true,
    });

    expect(reopened.incident.status).toBe('ATTRIBUTING');
    expect(reopened.preservedClosureIds).toHaveLength(1);
    expect(reopened.preservedVerificationIds.length).toBeGreaterThan(0);
    expect(reopened.linkedIncident?.recurrenceOf).toBe(ctx.incident.id);
    expect(reopened.linkedIncident?.status).toBe('DETECTED');

    const closures = await ctx.closures.listByIncident(ctx.incident.id);
    expect(closures).toHaveLength(1);
  });

  it('keeps list/history readable without live monitored-service telemetry', async () => {
    const ctx = await seedVerifyingFixture();
    const listed = await ctx.listIncidents({});
    expect(listed.incidents).toHaveLength(1);
    expect(listed.liveTelemetryRequired).toBe(false);

    const history = await ctx.getIncidentHistory({ incidentId: ctx.incident.id });
    expect(history.incident.id).toBe(ctx.incident.id);
    expect(history.liveTelemetryRequired).toBe(false);
  });

  it('pipeline stage runner wires verify → close for R1–R6 integration', async () => {
    const ctx = await seedVerifyingFixture({ withAttribution: true, causeType: 'POD' });
    const pipeline = createRunIncidentPipeline({
      verifyRecovery: ctx.verifyRecovery,
      closeIncident: ctx.closeIncident,
      incidents: ctx.incidents,
      audit: ctx.audit,
      clock: ctx.clock,
    });

    const out = await pipeline({
      stages: ['verify', 'close'],
      context: {
        incidentId: ctx.incident.id,
        execute: { executionId: ctx.execution.id },
        verifyInput: { recoveryTarget: { maxErrorRate: 0, minSli: 1 } },
        closeInput: {
          operatorRole: 'SRE',
          operatorId: OPERATOR,
          rationale: 'pipeline closure',
          budgetConsumedFailures: 3,
          budgetBasis: 'MEASURED',
        },
      },
    });

    expect(out.completed).toEqual(['verify', 'close']);
    expect(out.context.verify.result).toBe('PASSED');
    expect(out.context.close.incident.status).toBe('RESOLVED');
  });
});
