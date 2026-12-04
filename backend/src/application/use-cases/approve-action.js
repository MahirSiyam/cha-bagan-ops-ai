import { assertPermission } from './authorize-permission.js';
import { approvalMatchesDigest } from '../../domain/entities/remediation-action.js';
import {
  ConflictError,
  DependencyUnavailableError,
  ForbiddenError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * ApproveAction — approve the exact action digest. Reject unauthorized approvals.
 *
 * @param {{
 *   remediation: import('../ports/out/remediation-repository.js').RemediationRepository,
 *   approvals: import('../ports/out/approval-repository.js').ApprovalRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 *   defaultApprovalTtlMinutes?: number,
 * }} deps
 */
export function createApproveAction(deps) {
  const ttlMinutes = deps.defaultApprovalTtlMinutes ?? 60;

  /**
   * @param {{
   *   operatorRole: import('../../domain/value-objects/operator-role.js').OperatorRole,
   *   operatorId: string,
   *   actionId: string,
   *   expectedDigest: string,
   *   rationale: string,
   *   expiresAt?: string|null,
   * }} input
   */
  return async function approveAction(input) {
    assertPermission(input.operatorRole, 'APPROVE_PLAN');

    if (!deps.remediation || !deps.approvals) {
      throw new DependencyUnavailableError('Approval dependencies unavailable');
    }
    if (!input.rationale?.trim()) {
      throw new ForbiddenError('Approval rationale is required');
    }

    const action = await deps.remediation.findActionById(input.actionId);
    if (!action) {
      throw new NotFoundError(`Action ${input.actionId} not found`);
    }

    if (!approvalMatchesDigest(input.expectedDigest, action.actionDigest)) {
      throw new ConflictError(
        'Approval digest mismatch — approve the exact action and arguments',
      );
    }

    const decidedAt = deps.clock.nowIso();
    const expiresAt =
      input.expiresAt ??
      new Date(Date.parse(decidedAt) + ttlMinutes * 60_000).toISOString();

    const approval = await deps.approvals.append({
      actionId: action.id,
      actionDigest: action.actionDigest,
      decision: 'APPROVED',
      reviewerId: input.operatorId,
      rationale: input.rationale.trim(),
      decidedAt,
      expiresAt,
    });

    const plan = await deps.remediation.findPlanById(action.planId);
    if (plan && plan.status === 'PROPOSED') {
      await deps.remediation.savePlan({
        ...plan,
        status: 'APPROVED',
      });
    }

    if (deps.audit) {
      await deps.audit.append({
        incidentId: action.incidentId,
        eventType: 'remediation.approved',
        actorId: input.operatorId,
        actorLabel: input.operatorRole,
        entityType: 'approval',
        entityId: approval.id,
        note: input.rationale.trim(),
        beforeState: null,
        afterState: {
          actionId: action.id,
          actionDigest: action.actionDigest,
          expiresAt,
          reviewerRole: input.operatorRole,
        },
      });
    }

    return { approval, action };
  };
}
