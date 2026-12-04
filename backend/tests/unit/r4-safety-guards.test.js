import { describe, expect, it } from 'vitest';
import { recentHumanChangeGuard } from '../../src/domain/policies/safety-guards/recent-human-change.guard.js';
import { emergencyChangeGuard } from '../../src/domain/policies/safety-guards/emergency-change.guard.js';
import { gitOpsOwnershipGuard } from '../../src/domain/policies/safety-guards/gitops-ownership.guard.js';
import { idempotencyGuard } from '../../src/domain/policies/safety-guards/idempotency.guard.js';
import { reversibilityGuard } from '../../src/domain/policies/safety-guards/reversibility.guard.js';
import { blastRadiusGuard } from '../../src/domain/policies/safety-guards/blast-radius.guard.js';
import { authorizationGuard } from '../../src/domain/policies/safety-guards/authorization.guard.js';
import { requiredApprovalGuard } from '../../src/domain/policies/safety-guards/required-approval.guard.js';
import { syncWindowGuard } from '../../src/domain/policies/safety-guards/sync-window.guard.js';
import { autonomyPolicyGuard } from '../../src/domain/policies/safety-guards/autonomy-policy.guard.js';
import { createSafetyChain } from '../../src/domain/policies/safety-guards/safety-chain.js';
import { aggregateSafetyDecisions } from '../../src/domain/value-objects/safety-decision.js';

const baseAction = {
  ladder: 'ROLL_BACK',
  target: 'ledger-service',
  idempotency: 'NON_IDEMPOTENT',
  reversible: true,
  compensation: { type: 'RE_APPLY' },
  requiresApproval: true,
  blastRadius: { affectedServices: ['payments-api'], affectedPods: ['p1'] },
  preconditions: {},
};

describe('safety guards independently', () => {
  it('recent human change → HOLD', () => {
    const now = '2026-05-01T12:00:00.000Z';
    const verdict = recentHumanChangeGuard({
      action: baseAction,
      policy: { recentHumanMinutes: 30 },
      nowIso: now,
      recentChanges: [
        {
          principalType: 'HUMAN',
          author: 'alice',
          committedAt: '2026-05-01T11:45:00.000Z',
        },
      ],
    });
    expect(verdict.decision).toBe('HOLD');
    expect(verdict.guard).toBe('recent_human_change');
  });

  it('emergency change → HOLD', () => {
    const verdict = emergencyChangeGuard({
      action: baseAction,
      policy: { emergencyPattern: '^EMERGENCY-' },
      isEmergency: true,
      emergencyRecordId: 'EMERGENCY-42',
      recentChanges: [],
    });
    expect(verdict.decision).toBe('HOLD');
  });

  it('gitops ownership conflict → REFUSE (approval cannot bypass)', () => {
    const verdict = gitOpsOwnershipGuard({
      action: { ...baseAction, ladder: 'ROLL_BACK' },
      controllerOwned: true,
      controllerName: 'argocd-payments',
    });
    expect(verdict.decision).toBe('REFUSE');
    expect(verdict.evidence[0].bypassByApprovalForbidden).toBe(true);
  });

  it('idempotency NON_IDEMPOTENT → HOLD', () => {
    expect(idempotencyGuard({ action: baseAction }).decision).toBe('HOLD');
    expect(
      idempotencyGuard({
        action: { ...baseAction, idempotency: 'IDEMPOTENT' },
      }).decision,
    ).toBe('ALLOW');
  });

  it('reversibility without compensation → REFUSE when irreversible', () => {
    expect(
      reversibilityGuard({
        action: { ...baseAction, reversible: false, compensation: null },
      }).decision,
    ).toBe('REFUSE');
  });

  it('blast radius unbounded → REFUSE', () => {
    expect(
      blastRadiusGuard({
        action: baseAction,
        blastAssessment: {
          unbounded: true,
          affectedServices: ['a', 'b', 'c', 'd', 'e'],
          userFailedRequests: 500,
        },
      }).decision,
    ).toBe('REFUSE');
  });

  it('authorization refuses unauthorized role', () => {
    expect(
      authorizationGuard({
        action: baseAction,
        operatorRole: 'PLATFORM_ENGINEER',
      }).decision,
    ).toBe('REFUSE');
  });

  it('required approval refuses expired approval', () => {
    expect(
      requiredApprovalGuard({
        action: baseAction,
        approvalPresent: true,
        approvalExpired: true,
        approvalDigestMatches: true,
      }).decision,
    ).toBe('REFUSE');
  });

  it('extension guards: sync-window and autonomy', () => {
    expect(syncWindowGuard({ action: baseAction }).decision).toBe('ALLOW');
    expect(
      syncWindowGuard({ action: baseAction, withinSyncWindow: false }).decision,
    ).toBe('HOLD');
    expect(
      autonomyPolicyGuard({
        action: baseAction,
        autonomyLevel: 'REFUSE_AUTOMATION',
      }).decision,
    ).toBe('REFUSE');
  });
});

describe('conservative aggregation', () => {
  it('REFUSE is never overridden by ALLOW', () => {
    const aggregated = aggregateSafetyDecisions([
      { guard: 'a', decision: 'ALLOW', reason: 'ok', evidence: [] },
      { guard: 'b', decision: 'REFUSE', reason: 'no', evidence: [] },
      { guard: 'c', decision: 'HOLD', reason: 'wait', evidence: [] },
    ]);
    expect(aggregated.decision).toBe('REFUSE');
  });

  it('HOLD is not overridden by ALLOW', () => {
    const aggregated = aggregateSafetyDecisions([
      { guard: 'a', decision: 'ALLOW', reason: 'ok', evidence: [] },
      { guard: 'b', decision: 'HOLD', reason: 'wait', evidence: [] },
    ]);
    expect(aggregated.decision).toBe('HOLD');
  });
});

describe('scenario G theme — GitOps controller conflict (evidence-driven)', () => {
  it('combined chain REFUSE even when other guards would ALLOW/HOLD', () => {
    const chain = createSafetyChain();
    const result = chain.evaluate({
      action: {
        ...baseAction,
        ladder: 'ROLL_BACK',
        idempotency: 'IDEMPOTENT',
        reversible: true,
        compensation: { type: 'RE_APPLY' },
        requiresApproval: true,
      },
      policy: { recentHumanMinutes: 30, emergencyPattern: '^EMERGENCY-', rules: {} },
      nowIso: '2026-05-01T12:00:00.000Z',
      recentChanges: [],
      controllerOwned: true,
      controllerName: 'flux-ledger',
      operatorRole: 'SERVICE_OWNER',
      operatorAuthorized: true,
      approvalPresent: true,
      approvalExpired: false,
      approvalDigestMatches: true,
      blastAssessment: {
        affectedServices: ['ledger-service'],
        affectedPods: ['p1'],
        userFailedRequests: 2,
      },
    });
    expect(result.decision).toBe('REFUSE');
    expect(result.refusingGuards).toContain('gitops_ownership');
  });
});

describe('scenario F theme — recent human / emergency change (evidence-driven)', () => {
  it('recent human change forces HOLD (human approval)', () => {
    const chain = createSafetyChain();
    const result = chain.evaluate({
      action: {
        ladder: 'RETRY_BACKOFF',
        target: 'payments-api',
        idempotency: 'IDEMPOTENT',
        reversible: true,
        compensation: { type: 'RESTORE_DEFAULT_BACKOFF' },
        requiresApproval: false,
        blastRadius: {},
        preconditions: {},
      },
      policy: { recentHumanMinutes: 30, emergencyPattern: '^EMERGENCY-', rules: {} },
      nowIso: '2026-05-01T12:00:00.000Z',
      recentChanges: [
        {
          principalType: 'HUMAN',
          author: 'bob',
          committedAt: '2026-05-01T11:50:00.000Z',
        },
      ],
      controllerOwned: false,
    });
    expect(result.decision).toBe('HOLD');
    expect(result.holdingGuards).toContain('recent_human_change');
  });

  it('emergency change forces HOLD', () => {
    const chain = createSafetyChain();
    const result = chain.evaluate({
      action: {
        ladder: 'REFRESH',
        target: 'payments-api',
        idempotency: 'IDEMPOTENT',
        reversible: true,
        compensation: { type: 'NOOP' },
        requiresApproval: false,
        blastRadius: {},
        preconditions: {},
      },
      policy: { recentHumanMinutes: 30, emergencyPattern: '^EMERGENCY-', rules: {} },
      nowIso: '2026-05-01T12:00:00.000Z',
      recentChanges: [
        {
          isEmergency: true,
          emergencyRecordId: 'EMERGENCY-99',
          committedAt: '2026-05-01T11:00:00.000Z',
        },
      ],
      controllerOwned: false,
    });
    expect(result.decision).toBe('HOLD');
    expect(result.holdingGuards).toContain('emergency_change');
  });
});
