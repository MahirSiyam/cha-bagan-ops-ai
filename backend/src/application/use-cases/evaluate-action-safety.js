import { randomUUID } from 'node:crypto';
import { createSafetyChain } from '../../domain/policies/safety-guards/safety-chain.js';
import {
  fromPersistenceSafetyDecision,
  toPersistenceSafetyDecision,
} from '../../domain/value-objects/safety-decision.js';
import { approvalMatchesDigest } from '../../domain/entities/remediation-action.js';
import { roleHasPermission } from '../../domain/policies/role-permissions.js';
import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * EvaluateActionSafety — deterministic Chain of Responsibility.
 * LLM never decides safety.
 *
 * @param {{
 *   remediation: import('../ports/out/remediation-repository.js').RemediationRepository,
 *   safetyChecks: import('../ports/out/safety-check-repository.js').SafetyCheckRepository,
 *   safetyPolicies: import('../ports/out/safety-policy-repository.js').SafetyPolicyRepository,
 *   approvals?: import('../ports/out/approval-repository.js').ApprovalRepository | null,
 *   changeEvent?: import('../ports/out/change-event.js').ChangeEvent | null,
 *   blastRadius?: import('../ports/out/blast-radius-repository.js').BlastRadiusRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 *   safetyChain?: ReturnType<typeof createSafetyChain>,
 * }} deps
 */
export function createEvaluateActionSafety(deps) {
  const chain = deps.safetyChain ?? createSafetyChain();

  /**
   * @param {{
   *   actionId: string,
   *   operatorRole?: import('../../domain/value-objects/operator-role.js').OperatorRole|null,
   *   operatorAuthorized?: boolean,
   *   controllerOwned?: boolean,
   *   controllerName?: string|null,
   *   isEmergency?: boolean,
   *   emergencyRecordId?: string|null,
   *   recentChanges?: Array<object>,
   *   withinSyncWindow?: boolean,
   *   autonomyLevel?: string|null,
   *   persist?: boolean,
   * }} input
   */
  return async function evaluateActionSafety(input) {
    if (!deps.remediation || !deps.safetyChecks || !deps.safetyPolicies) {
      throw new DependencyUnavailableError('Safety evaluation dependencies unavailable');
    }

    const action = await deps.remediation.findActionById(input.actionId);
    if (!action) {
      throw new NotFoundError(`Action ${input.actionId} not found`);
    }

    const policy = await deps.safetyPolicies.findActive();
    if (!policy) {
      throw new DependencyUnavailableError('No active safety policy');
    }

    /**
     * Prefer server-side change events. Client-supplied recentChanges must never
     * suppress human/controller evidence (approval-bypass hardening).
     * @type {Array<object>}
     */
    let recentChanges = [];
    if (deps.changeEvent) {
      try {
        recentChanges = await deps.changeEvent.listChanges({
          service: action.target,
          incidentId: action.incidentId,
          from: new Date(
            Date.parse(deps.clock.nowIso()) - policy.recentHumanMinutes * 60_000,
          ).toISOString(),
          to: deps.clock.nowIso(),
        });
      } catch {
        recentChanges = [];
      }
    }
    if (recentChanges.length === 0 && Array.isArray(input.recentChanges)) {
      // Fallback only when change-event port has no data (fixture/demo).
      recentChanges = input.recentChanges;
    }

    const derivedControllerOwned = recentChanges.some(
      (change) =>
        Boolean(change?.controllerOwned) ||
        Boolean(change?.gitOpsOwner) ||
        Boolean(change?.metadata?.controllerOwned) ||
        Boolean(change?.metadata?.gitOpsOwner),
    );
    const derivedControllerName =
      input.controllerName ??
      recentChanges.find((c) => c?.gitOpsOwner || c?.metadata?.gitOpsOwner)
        ?.gitOpsOwner ??
      recentChanges.find((c) => c?.metadata?.gitOpsOwner)?.metadata?.gitOpsOwner ??
      recentChanges.find((c) => c?.author)?.author ??
      null;

    const derivedEmergency = recentChanges.some(
      (change) =>
        Boolean(change?.isEmergency) || Boolean(change?.metadata?.isEmergency),
    );
    const derivedEmergencyId =
      input.emergencyRecordId ??
      recentChanges.find((c) => c?.emergencyRecordId)?.emergencyRecordId ??
      recentChanges.find((c) => c?.metadata?.emergencyRecordId)?.metadata
        ?.emergencyRecordId ??
      null;

    const operatorAuthorized =
      input.operatorRole != null
        ? roleHasPermission(input.operatorRole, 'EXECUTE_REMEDIATION') ||
          roleHasPermission(input.operatorRole, 'APPROVE_PLAN')
        : Boolean(input.operatorAuthorized);

    /** @type {object|null} */
    let blastAssessment = action.blastRadius ?? null;
    if (deps.blastRadius) {
      const list = await deps.blastRadius.listByIncident(action.incidentId);
      const latest = list[list.length - 1];
      if (latest) {
        blastAssessment = {
          ...((action.blastRadius && typeof action.blastRadius === 'object'
            ? action.blastRadius
            : {})),
          affectedServices: latest.affectedServices,
          affectedPods: latest.affectedPods,
          userFailedRequests: latest.userFailedRequests,
          severity: latest.severitySnapshot?.severity,
        };
      }
    }

    const meta =
      action.arguments && typeof action.arguments === 'object'
        ? /** @type {any} */ (action.arguments)._meta ?? {}
        : {};

    let approvalPresent = false;
    let approvalExpired = false;
    let approvalDigestMatches = false;
    if (deps.approvals) {
      const approvals = await deps.approvals.listByAction(action.id);
      const latestApproved = approvals.find((a) => a.decision === 'APPROVED');
      if (latestApproved) {
        approvalPresent = true;
        approvalDigestMatches = approvalMatchesDigest(
          latestApproved.actionDigest,
          action.actionDigest,
        );
        if (latestApproved.expiresAt) {
          approvalExpired =
            Date.parse(latestApproved.expiresAt) <= Date.parse(deps.clock.nowIso());
        }
      }
    }

    const decision = chain.evaluate({
      action: {
        ...action,
        requiresApproval:
          meta.requiresApproval === true ||
          ['ROLL_BACK', 'QUARANTINE', 'CIRCUIT_BREAK', 'FALL_BACK'].includes(
            action.ladder,
          ),
        compensation: action.compensation,
      },
      policy: {
        recentHumanMinutes: policy.recentHumanMinutes,
        emergencyPattern: policy.emergencyPattern,
        rules: policy.rules,
      },
      nowIso: deps.clock.nowIso(),
      recentChanges,
      // Client may assert ownership (stricter) but cannot clear server-derived ownership.
      controllerOwned: Boolean(input.controllerOwned) || derivedControllerOwned,
      controllerName: derivedControllerName,
      isEmergency: Boolean(input.isEmergency) || derivedEmergency,
      emergencyRecordId: derivedEmergencyId,
      operatorRole: input.operatorRole ?? null,
      operatorAuthorized,
      blastAssessment,
      withinSyncWindow: input.withinSyncWindow,
      autonomyLevel: input.autonomyLevel ?? null,
      approvalPresent,
      approvalExpired,
      approvalDigestMatches,
    });

    /** @type {import('../ports/out/safety-check-repository.js').SafetyCheckRecord|null} */
    let safetyCheck = null;
    if (input.persist !== false) {
      safetyCheck = await deps.safetyChecks.append({
        id: randomUUID(),
        actionId: action.id,
        policyId: policy.id,
        decision: toPersistenceSafetyDecision(decision.decision),
        guards: decision.guards,
        reason: decision.reason,
        checkedAt: deps.clock.nowIso(),
      });

      if (deps.audit) {
        await deps.audit.append({
          incidentId: action.incidentId,
          eventType: 'safety.evaluated',
          actorId: null,
          actorLabel: 'safety-chain',
          entityType: 'remediation_action',
          entityId: action.id,
          note: decision.reason,
          beforeState: null,
          afterState: {
            decision: decision.decision,
            persistenceDecision: toPersistenceSafetyDecision(decision.decision),
            refusingGuards: decision.refusingGuards,
            holdingGuards: decision.holdingGuards,
            safetyCheckId: safetyCheck.id,
          },
        });
      }
    }

    return {
      actionId: action.id,
      actionDigest: action.actionDigest,
      decision: decision.decision,
      persistenceDecision: toPersistenceSafetyDecision(decision.decision),
      reason: decision.reason,
      guards: decision.guards,
      refusingGuards: decision.refusingGuards,
      holdingGuards: decision.holdingGuards,
      safetyCheck,
      evaluatedAt: deps.clock.nowIso(),
      // Convenience: map HOLD label used in product diagram
      hold: decision.decision === 'HOLD',
      domainDecision: fromPersistenceSafetyDecision(
        toPersistenceSafetyDecision(decision.decision),
      ),
    };
  };
}
