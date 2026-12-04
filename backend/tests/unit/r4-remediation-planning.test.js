import { describe, expect, it } from 'vitest';
import { selectRecoveryActions, RECOVERY_LADDER } from '../../src/domain/policies/recovery-ladder.js';
import { planRemediation } from '../../src/domain/engines/remediation-planning.engine.js';
import {
  computeActionDigest,
  createRemediationAction,
} from '../../src/domain/entities/remediation-action.js';
import { editRemediationPlan } from '../../src/domain/entities/remediation-plan.js';
import { createProposeRemediation } from '../../src/application/use-cases/propose-remediation.js';
import { createEvaluateActionSafety } from '../../src/application/use-cases/evaluate-action-safety.js';
import { createApproveAction } from '../../src/application/use-cases/approve-action.js';
import { createRejectAction } from '../../src/application/use-cases/reject-action.js';
import { createEditPlan } from '../../src/application/use-cases/edit-plan.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { createInMemoryRemediationRepository } from '../../src/infrastructure/database/in-memory-remediation-repository.js';
import { createInMemoryApprovalRepository } from '../../src/infrastructure/database/in-memory-approval-repository.js';
import { createInMemorySafetyCheckRepository } from '../../src/infrastructure/database/in-memory-safety-check-repository.js';
import { createInMemorySafetyPolicyRepository } from '../../src/infrastructure/database/in-memory-safety-policy-repository.js';
import { createInMemoryAttributionRepository } from '../../src/infrastructure/database/in-memory-attribution-repository.js';
import { createInMemoryAuditStore } from '../../src/infrastructure/audit/in-memory-audit-store.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';
import { ForbiddenError } from '../../src/domain/errors/http-domain-error.js';

describe('recovery ladder', () => {
  it('orders levels least to most invasive', () => {
    expect([...RECOVERY_LADDER]).toEqual([
      'RETRY_BACKOFF',
      'REFRESH',
      'CIRCUIT_BREAK',
      'FALL_BACK',
      'ROLL_BACK',
      'QUARANTINE',
      'ESCALATE',
    ]);
  });

  it('selects by evidence preconditions — not the full ladder', () => {
    const selected = selectRecoveryActions({
      serviceId: 'payments-api',
      causeType: 'POD',
      causalComponent: 'pod-a',
      isolatedPod: true,
      evidenceIds: ['e1'],
    });
    expect(selected.some((a) => a.ladder === 'QUARANTINE')).toBe(true);
    expect(selected.length).toBeLessThanOrEqual(3);
    expect(selected.every((a) => a.expectedOutcome && a.compensation)).toBe(true);
  });
});

describe('action digest immutability', () => {
  it('changes when arguments change', () => {
    const a = computeActionDigest({
      ladder: 'ROLL_BACK',
      target: 'ledger-service',
      arguments: { toRevision: 'abc' },
    });
    const b = computeActionDigest({
      ladder: 'ROLL_BACK',
      target: 'ledger-service',
      arguments: { toRevision: 'def' },
    });
    expect(a).not.toBe(b);
  });
});

describe('planRemediation engine', () => {
  it('builds plan with digests and evidence references', () => {
    const { plan } = planRemediation({
      planId: '11111111-1111-1111-1111-111111111111',
      incidentId: '22222222-2222-2222-2222-222222222222',
      serviceId: 'payments-api',
      attribution: {
        causeType: 'DEPENDENCY',
        causalServiceId: 'ledger-service',
        causalComponent: 'ledger-core',
      },
      blastRadius: {
        affectedServices: ['payments-api', 'ledger-service'],
        amplification: { loadAmplification: 2 },
        userFailedRequests: 5,
      },
      severity: 'SEV-2',
      evidenceIds: ['ev-1', 'ev-2'],
    });
    expect(plan.actions.length).toBeGreaterThan(0);
    expect(plan.actions[0].actionDigest).toHaveLength(64);
    expect(plan.actions[0].evidenceReferences).toEqual(['ev-1', 'ev-2']);
  });
});

describe('Propose / Evaluate / Approve / Reject / Edit use cases', () => {
  async function seed() {
    const clock = createSystemClockAdapter();
    const incidents = createInMemoryIncidentRepository();
    const remediation = createInMemoryRemediationRepository();
    const approvals = createInMemoryApprovalRepository();
    const safetyChecks = createInMemorySafetyCheckRepository();
    const safetyPolicies = createInMemorySafetyPolicyRepository();
    const attributions = createInMemoryAttributionRepository();
    const audit = createInMemoryAuditStore({ clock });

    const incident = await incidents.save({
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      runId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      serviceId: 'payments-api',
      summary: 'ledger upstream',
      fingerprint: 'fp-r4',
      category: 'INTERNAL_SYSTEM_ERROR',
      severity: 'SEV-2',
      severityReason: 'confined dependency',
      status: 'ATTRIBUTED',
      decisionStatus: 'PENDING',
      recurrenceOf: null,
      detectedAt: '2026-05-01T10:00:00.000Z',
      updatedAt: '2026-05-01T10:00:00.000Z',
      statusEnteredAt: '2026-05-01T10:00:00.000Z',
      version: 1,
    });

    await attributions.save({
      id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      runId: incident.runId,
      incidentId: incident.id,
      analysisId: null,
      revisionId: null,
      causeType: 'DEPENDENCY',
      status: 'PROPOSED',
      causalServiceId: 'ledger-service',
      causalComponent: 'ledger-core',
      explanation: 'upstream',
      ruledOut: [],
      missingEvidence: [],
      reviewerId: null,
      reviewedAt: null,
      reviewNote: null,
    });

    return {
      clock,
      incidents,
      remediation,
      approvals,
      safetyChecks,
      safetyPolicies,
      attributions,
      audit,
      incident,
    };
  }

  it('proposes plan, evaluates safety, and persists checks without executing', async () => {
    const ctx = await seed();
    const propose = createProposeRemediation({
      incidents: ctx.incidents,
      remediation: ctx.remediation,
      attributions: ctx.attributions,
      audit: ctx.audit,
      clock: ctx.clock,
    });
    const proposed = await propose({
      incidentId: ctx.incident.id,
      useLlm: false,
    });
    expect(proposed.actions.length).toBeGreaterThan(0);

    const evaluate = createEvaluateActionSafety({
      remediation: ctx.remediation,
      safetyChecks: ctx.safetyChecks,
      safetyPolicies: ctx.safetyPolicies,
      approvals: ctx.approvals,
      audit: ctx.audit,
      clock: ctx.clock,
    });
    const safety = await evaluate({
      actionId: proposed.actions[0].id,
      recentChanges: [],
      controllerOwned: false,
    });
    expect(['ALLOW', 'HOLD', 'REFUSE']).toContain(safety.decision);
    expect(safety.safetyCheck).toBeTruthy();
    expect(safety.guards.length).toBeGreaterThanOrEqual(8);
  });

  it('approves exact digest and rejects unauthorized role', async () => {
    const ctx = await seed();
    const propose = createProposeRemediation({
      incidents: ctx.incidents,
      remediation: ctx.remediation,
      attributions: ctx.attributions,
      audit: ctx.audit,
      clock: ctx.clock,
    });
    const proposed = await propose({ incidentId: ctx.incident.id, useLlm: false });
    const action = proposed.actions[0];

    const approve = createApproveAction({
      remediation: ctx.remediation,
      approvals: ctx.approvals,
      audit: ctx.audit,
      clock: ctx.clock,
    });

    await expect(
      approve({
        operatorRole: 'SRE',
        operatorId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
        actionId: action.id,
        expectedDigest: action.actionDigest,
        rationale: 'looks good',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const { approval } = await approve({
      operatorRole: 'SERVICE_OWNER',
      operatorId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
      actionId: action.id,
      expectedDigest: action.actionDigest,
      rationale: 'Approved exact digest',
    });
    expect(approval.decision).toBe('APPROVED');
    expect(approval.actionDigest).toBe(action.actionDigest);
  });

  it('edit plan invalidates previous approvals for changed digests', async () => {
    const ctx = await seed();
    const propose = createProposeRemediation({
      incidents: ctx.incidents,
      remediation: ctx.remediation,
      attributions: ctx.attributions,
      audit: ctx.audit,
      clock: ctx.clock,
    });
    const proposed = await propose({ incidentId: ctx.incident.id, useLlm: false });
    const action = proposed.actions[0];

    const approve = createApproveAction({
      remediation: ctx.remediation,
      approvals: ctx.approvals,
      audit: ctx.audit,
      clock: ctx.clock,
    });
    await approve({
      operatorRole: 'ENGINEERING_MANAGER',
      operatorId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
      actionId: action.id,
      expectedDigest: action.actionDigest,
      rationale: 'ok',
    });

    const edit = createEditPlan({
      remediation: ctx.remediation,
      approvals: ctx.approvals,
      audit: ctx.audit,
      clock: ctx.clock,
    });
    const edited = await edit({
      operatorRole: 'ADMIN',
      operatorId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
      planId: proposed.plan.id,
      rationale: 'tighten arguments',
      actions: [
        {
          ladder: action.ladder,
          target: action.target,
          arguments: { ...(action.arguments ?? {}), maxAttempts: 5 },
          expectedOutcome: action.expectedOutcome,
          idempotency: /** @type {any} */ (action.idempotency),
          reversible: action.reversible,
          compensation: action.compensation,
          blastRadius: action.blastRadius,
          requiresApproval: true,
        },
      ],
    });

    expect(edited.invalidatedDigests.length).toBeGreaterThan(0);
    const history = await ctx.approvals.listByAction(action.id);
    expect(history.some((h) => h.decision === 'REVOKED')).toBe(true);

    const evaluate = createEvaluateActionSafety({
      remediation: ctx.remediation,
      safetyChecks: ctx.safetyChecks,
      safetyPolicies: ctx.safetyPolicies,
      approvals: ctx.approvals,
      audit: ctx.audit,
      clock: ctx.clock,
    });
    const safety = await evaluate({
      actionId: edited.actions[0].id,
      recentChanges: [],
    });
    // New action still requires approval (HOLD) — old approval does not apply.
    expect(['HOLD', 'REFUSE']).toContain(safety.decision);
  });

  it('reject records immutable rejection history', async () => {
    const ctx = await seed();
    const propose = createProposeRemediation({
      incidents: ctx.incidents,
      remediation: ctx.remediation,
      attributions: ctx.attributions,
      audit: ctx.audit,
      clock: ctx.clock,
    });
    const proposed = await propose({ incidentId: ctx.incident.id, useLlm: false });
    const reject = createRejectAction({
      remediation: ctx.remediation,
      approvals: ctx.approvals,
      audit: ctx.audit,
      clock: ctx.clock,
    });
    const { approval } = await reject({
      operatorRole: 'SERVICE_OWNER',
      operatorId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
      actionId: proposed.actions[0].id,
      rationale: 'Too risky right now',
    });
    expect(approval.decision).toBe('REJECTED');
  });
});

describe('editRemediationPlan domain', () => {
  it('supersedes previous version', () => {
    const action = createRemediationAction({
      id: 'a1',
      incidentId: 'i1',
      planId: 'p1',
      position: 1,
      ladder: 'ESCALATE',
      target: 'oncall',
      arguments: { reason: 'x' },
      idempotency: 'IDEMPOTENT',
      reversible: true,
      blastRadius: {},
      preconditions: {},
      compensation: { type: 'NOOP' },
      expectedOutcome: 'escalate',
      evidenceReferences: [],
      riskAssessment: 'NONE',
      requiresApproval: false,
    });
    const previous = {
      id: 'p1',
      incidentId: 'i1',
      version: 1,
      status: /** @type {const} */ ('PROPOSED'),
      summary: 'v1',
      actions: [action],
      evidenceIds: [],
      rationale: null,
    };
    const { plan, superseded, invalidatedDigests } = editRemediationPlan(previous, {
      id: 'p2',
      actions: [
        {
          id: 'a2',
          incidentId: 'i1',
          planId: 'p2',
          position: 1,
          ladder: 'ESCALATE',
          target: 'oncall',
          arguments: { reason: 'y' },
          idempotency: 'IDEMPOTENT',
          reversible: true,
          blastRadius: {},
          preconditions: {},
          compensation: { type: 'NOOP' },
          expectedOutcome: 'escalate',
          evidenceReferences: [],
          riskAssessment: 'NONE',
          requiresApproval: false,
        },
      ],
    });
    expect(plan.version).toBe(2);
    expect(superseded.status).toBe('SUPERSEDED');
    expect(invalidatedDigests).toContain(action.actionDigest);
  });
});
