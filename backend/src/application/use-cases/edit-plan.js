import { randomUUID } from 'node:crypto';
import { editRemediationPlan } from '../../domain/entities/remediation-plan.js';
import { createRemediationAction } from '../../domain/entities/remediation-action.js';
import { assertPermission } from './authorize-permission.js';
import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * EditPlan — creates a new action version and invalidates previous approvals
 * for changed digests. Does not execute.
 *
 * @param {{
 *   remediation: import('../ports/out/remediation-repository.js').RemediationRepository,
 *   approvals?: import('../ports/out/approval-repository.js').ApprovalRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createEditPlan(deps) {
  /**
   * @param {{
   *   operatorRole: import('../../domain/value-objects/operator-role.js').OperatorRole,
   *   operatorId: string,
   *   planId: string,
   *   summary?: string,
   *   rationale?: string,
   *   actions: Array<{
   *     ladder: string,
   *     target: string,
   *     arguments?: Record<string, unknown>,
   *     expectedOutcome: string,
   *     idempotency: 'IDEMPOTENT'|'NON_IDEMPOTENT'|'IRREVERSIBLE',
   *     reversible: boolean,
   *     blastRadius?: unknown,
   *     preconditions?: unknown,
   *     compensation?: unknown,
   *     evidenceReferences?: string[],
   *     riskAssessment?: string,
   *     requiresApproval?: boolean,
   *     targetObjectId?: string|null,
   *   }>,
   * }} input
   */
  return async function editPlan(input) {
    assertPermission(input.operatorRole, 'APPROVE_PLAN');

    if (!deps.remediation) {
      throw new DependencyUnavailableError('Remediation store unavailable');
    }

    const previousPlan = await deps.remediation.findPlanById(input.planId);
    if (!previousPlan) {
      throw new NotFoundError(`Plan ${input.planId} not found`);
    }

    const previousActions = await deps.remediation.listActionsByPlan(previousPlan.id);
    const previousEntity = {
      id: previousPlan.id,
      incidentId: previousPlan.incidentId,
      version: previousPlan.version,
      status: /** @type {any} */ (previousPlan.status),
      summary: previousPlan.summary,
      actions: previousActions.map((a) =>
        createRemediationAction({
          id: a.id,
          incidentId: a.incidentId,
          planId: a.planId,
          position: a.position,
          ladder: a.ladder,
          targetObjectId: a.targetObjectId,
          target: a.target,
          arguments: a.arguments,
          actionDigest: a.actionDigest,
          idempotency: /** @type {any} */ (a.idempotency),
          reversible: a.reversible,
          blastRadius: a.blastRadius,
          preconditions: a.preconditions,
          compensation: a.compensation,
          expectedOutcome: a.expectedOutcome,
          evidenceReferences: [],
          riskAssessment: 'UNKNOWN',
          requiresApproval: true,
        }),
      ),
      evidenceIds: [],
      rationale: null,
      createdAt: previousPlan.createdAt,
    };

    const newPlanId = randomUUID();
    const { plan, superseded, invalidatedDigests } = editRemediationPlan(
      previousEntity,
      {
        id: newPlanId,
        summary: input.summary,
        rationale: input.rationale,
        actions: input.actions.map((a, index) => ({
          id: randomUUID(),
          incidentId: previousPlan.incidentId,
          planId: newPlanId,
          position: index + 1,
          ladder: a.ladder,
          targetObjectId: a.targetObjectId ?? null,
          target: a.target,
          arguments: a.arguments ?? {},
          idempotency: a.idempotency,
          reversible: a.reversible,
          blastRadius: a.blastRadius ?? {},
          preconditions: a.preconditions ?? {},
          compensation: a.compensation ?? null,
          expectedOutcome: a.expectedOutcome,
          evidenceReferences: a.evidenceReferences ?? [],
          riskAssessment: a.riskAssessment ?? 'UNKNOWN',
          requiresApproval: a.requiresApproval !== false,
        })),
      },
    );

    await deps.remediation.savePlan({
      ...previousPlan,
      status: superseded.status,
    });

    const savedPlan = await deps.remediation.savePlan({
      id: plan.id,
      incidentId: plan.incidentId,
      version: plan.version,
      status: plan.status,
      summary: plan.summary,
    });

    /** @type {import('../ports/out/remediation-repository.js').RemediationActionRecord[]} */
    const savedActions = [];
    for (const action of plan.actions) {
      savedActions.push(
        await deps.remediation.appendAction({
          id: action.id,
          incidentId: action.incidentId,
          planId: plan.id,
          position: action.position,
          ladder: action.ladder,
          targetObjectId: action.targetObjectId,
          target: action.target,
          arguments: {
            ...action.arguments,
            _meta: {
              evidenceReferences: action.evidenceReferences,
              riskAssessment: action.riskAssessment,
              requiresApproval: action.requiresApproval,
            },
          },
          actionDigest: action.actionDigest,
          idempotency: action.idempotency,
          reversible: action.reversible,
          blastRadius: action.blastRadius,
          preconditions: action.preconditions,
          compensation: action.compensation,
          expectedOutcome: action.expectedOutcome,
        }),
      );
    }

    // Invalidate previous approvals for changed digests (append REVOKED history).
    if (deps.approvals && invalidatedDigests.length > 0) {
      for (const prev of previousActions) {
        if (!invalidatedDigests.includes(prev.actionDigest)) continue;
        const prior = await deps.approvals.listByAction(prev.id);
        if (prior.some((a) => a.decision === 'APPROVED')) {
          await deps.approvals.append({
            actionId: prev.id,
            actionDigest: prev.actionDigest,
            decision: 'REVOKED',
            reviewerId: input.operatorId,
            rationale: 'Plan edit created new action version; prior approval invalidated',
            decidedAt: deps.clock.nowIso(),
            expiresAt: null,
          });
        }
      }
    }

    if (deps.audit) {
      await deps.audit.append({
        incidentId: previousPlan.incidentId,
        eventType: 'remediation.plan_edited',
        actorId: input.operatorId,
        actorLabel: input.operatorRole,
        entityType: 'remediation_plan',
        entityId: plan.id,
        note: input.rationale ?? 'Plan edited',
        beforeState: {
          planId: previousPlan.id,
          version: previousPlan.version,
          invalidatedDigests,
        },
        afterState: {
          planId: plan.id,
          version: plan.version,
          actionDigests: savedActions.map((a) => a.actionDigest),
        },
      });
    }

    return {
      plan: savedPlan,
      actions: savedActions,
      supersededPlanId: previousPlan.id,
      invalidatedDigests,
      editedAt: deps.clock.nowIso(),
    };
  };
}
