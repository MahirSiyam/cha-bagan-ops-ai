import { assertPermission } from './authorize-permission.js';
import {
  DependencyUnavailableError,
  ForbiddenError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * RejectAction — record rejection with identity, role, timestamp and rationale.
 *
 * @param {{
 *   remediation: import('../ports/out/remediation-repository.js').RemediationRepository,
 *   approvals: import('../ports/out/approval-repository.js').ApprovalRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createRejectAction(deps) {
  /**
   * @param {{
   *   operatorRole: import('../../domain/value-objects/operator-role.js').OperatorRole,
   *   operatorId: string,
   *   actionId: string,
   *   rationale: string,
   * }} input
   */
  return async function rejectAction(input) {
    assertPermission(input.operatorRole, 'APPROVE_PLAN');

    if (!deps.remediation || !deps.approvals) {
      throw new DependencyUnavailableError('Rejection dependencies unavailable');
    }
    if (!input.rationale?.trim()) {
      throw new ForbiddenError('Rejection rationale is required');
    }

    const action = await deps.remediation.findActionById(input.actionId);
    if (!action) {
      throw new NotFoundError(`Action ${input.actionId} not found`);
    }

    const decidedAt = deps.clock.nowIso();
    const approval = await deps.approvals.append({
      actionId: action.id,
      actionDigest: action.actionDigest,
      decision: 'REJECTED',
      reviewerId: input.operatorId,
      rationale: input.rationale.trim(),
      decidedAt,
      expiresAt: null,
    });

    const plan = await deps.remediation.findPlanById(action.planId);
    if (plan) {
      await deps.remediation.savePlan({
        ...plan,
        status: 'REJECTED',
      });
    }

    if (deps.audit) {
      await deps.audit.append({
        incidentId: action.incidentId,
        eventType: 'remediation.rejected',
        actorId: input.operatorId,
        actorLabel: input.operatorRole,
        entityType: 'approval',
        entityId: approval.id,
        note: input.rationale.trim(),
        beforeState: null,
        afterState: {
          actionId: action.id,
          actionDigest: action.actionDigest,
          decision: 'REJECTED',
        },
      });
    }

    return { approval, action };
  };
}
