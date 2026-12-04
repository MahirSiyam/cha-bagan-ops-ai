import { randomUUID } from 'node:crypto';
import { assertPermission } from './authorize-permission.js';
import { createRemediationCommand } from '../../domain/commands/remediation-command.js';
import { createExecutionResult } from '../../domain/value-objects/execution-result.js';
import {
  assertApprovalValidForExecution,
  assertIncidentAllowsExecution,
  executionSuccessTransitions,
} from '../../domain/policies/execution-preconditions.js';
import { DomainError } from '../../domain/errors/domain-error.js';
import {
  ConflictError,
  DependencyUnavailableError,
  ForbiddenError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';
import { createReplayAction } from './replay-action.js';
import { createEvaluateActionSafety } from './evaluate-action-safety.js';

/**
 * ExecuteRemediation — Command + UoW + Outbox + Remediation port.
 * Never marks incident RESOLVED on success.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   remediationRepo: import('../ports/out/remediation-repository.js').RemediationRepository,
 *   executions: import('../ports/out/execution-repository.js').ExecutionRepository,
 *   approvals: import('../ports/out/approval-repository.js').ApprovalRepository,
 *   safetyChecks: import('../ports/out/safety-check-repository.js').SafetyCheckRepository,
 *   safetyPolicies: import('../ports/out/safety-policy-repository.js').SafetyPolicyRepository,
 *   outbox: import('../ports/out/outbox-repository.js').OutboxRepository,
 *   remediationPort: import('../ports/out/remediation.js').Remediation,
 *   unitOfWork?: import('../ports/out/unit-of-work.js').UnitOfWork | null,
 *   changeEvent?: import('../ports/out/change-event.js').ChangeEvent | null,
 *   blastRadius?: import('../ports/out/blast-radius-repository.js').BlastRadiusRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 *   evaluateActionSafety?: ReturnType<typeof createEvaluateActionSafety>,
 * }} deps
 */
export function createExecuteRemediation(deps) {
  const replay = createReplayAction({
    incidents: deps.incidents,
    executions: deps.executions,
    audit: deps.audit,
    clock: deps.clock,
  });

  const evaluateSafety =
    deps.evaluateActionSafety ??
    createEvaluateActionSafety({
      remediation: deps.remediationRepo,
      safetyChecks: deps.safetyChecks,
      safetyPolicies: deps.safetyPolicies,
      approvals: deps.approvals,
      changeEvent: deps.changeEvent,
      blastRadius: deps.blastRadius,
      audit: deps.audit,
      clock: deps.clock,
    });

  /**
   * @param {{
   *   operatorRole: import('../../domain/value-objects/operator-role.js').OperatorRole,
   *   operatorId: string,
   *   incidentId: string,
   *   actionId: string,
   *   idempotencyKey: string,
   *   expectedDigest: string,
   *   controllerOwned?: boolean,
   *   controllerName?: string|null,
   *   recentChanges?: Array<object>,
   *   dryRun?: boolean,
   *   expectedBefore?: unknown,
   *   expectedVersion?: number|null,
   *   queue?: boolean,
   * }} input
   */
  return async function executeRemediation(input) {
    assertPermission(input.operatorRole, 'EXECUTE_REMEDIATION');

    if (
      !deps.incidents ||
      !deps.remediationRepo ||
      !deps.executions ||
      !deps.approvals ||
      !deps.outbox ||
      !deps.remediationPort
    ) {
      throw new DependencyUnavailableError('Execution dependencies unavailable');
    }

    const run = async () => {
      const incident = await deps.incidents.findById(input.incidentId);
      if (!incident) {
        throw new NotFoundError(`Incident ${input.incidentId} not found`);
      }

      const action = await deps.remediationRepo.findActionById(input.actionId);
      if (!action || action.incidentId !== incident.id) {
        throw new NotFoundError(`Action ${input.actionId} not found for incident`);
      }

      if (action.actionDigest !== input.expectedDigest) {
        throw new ConflictError(
          'Submitted digest does not match stored action — refuse execution',
        );
      }

      // Idempotent replay path (works in VERIFYING / RESOLVED).
      const prior = await deps.executions.findByIdempotencyKey(
        incident.id,
        input.idempotencyKey,
      );
      if (prior) {
        return replay({
          incidentId: incident.id,
          idempotencyKey: input.idempotencyKey,
          actionDigest: input.expectedDigest,
          actorLabel: input.operatorRole,
          actorId: input.operatorId,
        });
      }

      assertIncidentAllowsExecution(incident.status, { replay: false });

      const approvals = await deps.approvals.listByAction(action.id);
      const latestApproved = approvals.find((a) => a.decision === 'APPROVED') ?? null;
      const approvalCheck = assertApprovalValidForExecution(
        {
          ...action,
          requiresApproval: action.arguments?._meta?.requiresApproval,
        },
        latestApproved,
        deps.clock.nowIso(),
      );

      // Re-evaluate all safety guards immediately before execution.
      // evaluateActionSafety prefers change-event ports; optional input flags can only
      // tighten (OR) ownership / emergency — HTTP adapters must not forward client bypasses.
      const safety = await evaluateSafety({
        actionId: action.id,
        operatorRole: input.operatorRole,
        controllerOwned: input.controllerOwned,
        controllerName: input.controllerName,
        recentChanges: input.recentChanges,
        persist: input.persist !== false,
      });

      if (safety.decision === 'REFUSE') {
        const refusedId = randomUUID();
        const refused = await deps.executions.save({
          id: refusedId,
          incidentId: incident.id,
          actionId: action.id,
          idempotencyKey: input.idempotencyKey,
          actionDigest: action.actionDigest,
          status: 'REFUSED',
          actorId: input.operatorId,
          actorLabel: input.operatorRole,
          safetyCheckId: safety.safetyCheck?.id ?? randomUUID(),
          approvalId: approvalCheck.approvalId,
          beforeState: null,
          afterState: null,
          outcome: {
            refused: true,
            reason: safety.reason,
            refusingGuards: safety.refusingGuards,
          },
          startedAt: deps.clock.nowIso(),
          completedAt: deps.clock.nowIso(),
        });

        if (deps.audit) {
          await deps.audit.append({
            incidentId: incident.id,
            eventType: 'remediation.execution_refused',
            actorId: input.operatorId,
            actorLabel: input.operatorRole,
            entityType: 'action_execution',
            entityId: refused.id,
            note: safety.reason,
            beforeState: null,
            afterState: refused.outcome,
          });
        }

        // Escalate permanently refused controller conflicts.
        if (safety.refusingGuards.includes('gitops_ownership')) {
          if (['PLANNING', 'AWAITING_APPROVAL', 'EXECUTING'].includes(incident.status)) {
            await deps.incidents.save({
              ...incident,
              status: 'ESCALATED',
              updatedAt: deps.clock.nowIso(),
              version: incident.version + 1,
            });
          }
        }

        return createExecutionResult({
          executionId: refused.id,
          actionId: action.id,
          incidentId: incident.id,
          idempotencyKey: input.idempotencyKey,
          actionDigest: action.actionDigest,
          status: 'REFUSED',
          replay: false,
          disposition: 'REFUSED',
          beforeState: null,
          afterState: null,
          outcome: refused.outcome,
          evidenceIds: [],
          safetyCheckId: refused.safetyCheckId,
          approvalId: refused.approvalId,
          message: safety.reason,
        });
      }

      if (safety.decision === 'HOLD' && !approvalCheck.approvalId) {
        throw new ForbiddenError(
          'Safety HOLD without valid approval — cannot execute',
        );
      }

      const command = createRemediationCommand({
        commandId: randomUUID(),
        kind: 'EXECUTE',
        incidentId: incident.id,
        actionId: action.id,
        actionDigest: action.actionDigest,
        idempotencyKey: input.idempotencyKey,
        ladder: action.ladder,
        target: action.target,
        arguments: action.arguments,
        compensation: action.compensation,
        actorId: input.operatorId,
        actorLabel: input.operatorRole,
        dryRun: Boolean(input.dryRun),
        createdAt: deps.clock.nowIso(),
      });

      const executionId = randomUUID();
      const startedAt = deps.clock.nowIso();
      if (!safety.safetyCheck?.id) {
        throw new DependencyUnavailableError(
          'Safety check must be persisted before execution',
        );
      }

      /** @type {import('../ports/out/execution-repository.js').ActionExecution} */
      let execution;
      try {
        execution = await deps.executions.save({
          id: executionId,
          incidentId: incident.id,
          actionId: action.id,
          idempotencyKey: input.idempotencyKey,
          actionDigest: action.actionDigest,
          status: 'RUNNING',
          actorId: input.operatorId,
          actorLabel: input.operatorRole,
          safetyCheckId: safety.safetyCheck.id,
          approvalId: approvalCheck.approvalId,
          beforeState: null,
          afterState: null,
          outcome: null,
          startedAt,
          completedAt: null,
        });
      } catch (error) {
        // Concurrent duplicate — unique constraint; safe replay of winner.
        if (error instanceof ConflictError) {
          return replay({
            incidentId: incident.id,
            idempotencyKey: input.idempotencyKey,
            actionDigest: input.expectedDigest,
            actorLabel: input.operatorRole,
            actorId: input.operatorId,
          });
        }
        throw error;
      }

      /** @type {import('../ports/out/remediation.js').RemediationAdapterResult} */
      let adapterResult;
      try {
        adapterResult = await deps.remediationPort.execute({
          actionId: action.id,
          commandId: command.commandId,
          type: action.ladder,
          params: {
            ...action.arguments,
            objectId: action.targetObjectId,
            targetObjectId: action.targetObjectId,
          },
          actionDigest: action.actionDigest,
          idempotencyKey: input.idempotencyKey,
          runId: incident.runId,
          targetObjectId: action.targetObjectId,
          target: action.target,
          dryRun: Boolean(input.dryRun),
          expectedBefore: input.expectedBefore,
          expectedVersion: input.expectedVersion ?? null,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const code =
          error instanceof DomainError ? error.code : 'EXECUTION_FAILED';
        execution = await deps.executions.save({
          ...execution,
          status: 'FAILED',
          beforeState: null,
          afterState: null,
          outcome: { failed: true, message, code },
          completedAt: deps.clock.nowIso(),
        });

        await deps.outbox.enqueue({
          eventType: 'remediation.execution.failed',
          aggregateId: incident.id,
          dedupeKey: `exec-failed:${execution.id}`,
          payload: {
            executionId: execution.id,
            actionId: action.id,
            command,
            error: message,
            code,
          },
        });

        if (code === 'STALE_CONFIGURATION') {
          throw new ConflictError(message);
        }
        throw error;
      }

      const completedAt = deps.clock.nowIso();
      execution = await deps.executions.save({
        ...execution,
        status: 'SUCCEEDED',
        beforeState: adapterResult.beforeState ?? null,
        afterState: adapterResult.afterState ?? null,
        outcome: {
          adapterStatus: adapterResult.status,
          message: adapterResult.message,
          details: adapterResult.details ?? {},
          commandId: command.commandId,
        },
        completedAt,
      });

      // Transition toward VERIFYING — never RESOLVED from execution alone.
      let current = incident;
      for (const next of executionSuccessTransitions(current.status)) {
        current = await deps.incidents.save({
          ...current,
          status: next,
          updatedAt: completedAt,
          version: current.version + 1,
        });
      }

      await deps.outbox.enqueue({
        eventType: 'remediation.execution.succeeded',
        aggregateId: incident.id,
        dedupeKey: `exec-ok:${execution.id}:${action.actionDigest}`,
        payload: {
          executionId: execution.id,
          actionId: action.id,
          command,
          beforeState: execution.beforeState,
          afterState: execution.afterState,
          compensation: action.compensation,
        },
      });

      // Saga compensation contract mirror (queued, not auto-run).
      await deps.outbox.enqueue({
        eventType: 'remediation.compensation.available',
        aggregateId: incident.id,
        dedupeKey: `exec-compensate:${execution.id}`,
        payload: {
          executionId: execution.id,
          actionId: action.id,
          compensation: action.compensation,
          command: {
            ...command,
            kind: 'COMPENSATE',
          },
        },
      });

      if (deps.audit) {
        await deps.audit.append({
          incidentId: incident.id,
          eventType: 'remediation.executed',
          actorId: input.operatorId,
          actorLabel: input.operatorRole,
          entityType: 'action_execution',
          entityId: execution.id,
          note: adapterResult.message ?? 'Execution succeeded',
          beforeState: execution.beforeState,
          afterState: {
            after: execution.afterState,
            incidentStatus: current.status,
            outcome: execution.outcome,
          },
        });
      }

      return createExecutionResult({
        executionId: execution.id,
        actionId: action.id,
        incidentId: incident.id,
        idempotencyKey: input.idempotencyKey,
        actionDigest: action.actionDigest,
        status: 'SUCCEEDED',
        replay: false,
        disposition: 'APPLIED',
        beforeState: execution.beforeState,
        afterState: execution.afterState,
        outcome: execution.outcome,
        evidenceIds: [],
        safetyCheckId: execution.safetyCheckId,
        approvalId: execution.approvalId,
        message: adapterResult.message ?? 'Execution succeeded',
      });
    };

    // Prefer UnitOfWork when available for atomic commit/rollback.
    if (deps.unitOfWork && input.persist !== false) {
      try {
        return /** @type {Awaited<ReturnType<typeof run>>} */ (
          await deps.unitOfWork.run(async (ctx) => {
            // Rebind transactional repos when present on UoW context.
            const transactional = createExecuteRemediation({
              ...deps,
              incidents: ctx.incidents ?? deps.incidents,
              remediationRepo: ctx.remediation ?? deps.remediationRepo,
              executions: ctx.executions ?? deps.executions,
              approvals: ctx.approvals ?? deps.approvals,
              safetyChecks: ctx.safetyChecks ?? deps.safetyChecks,
              safetyPolicies: ctx.safetyPolicies ?? deps.safetyPolicies,
              outbox: ctx.outbox ?? deps.outbox,
              audit: ctx.audit ?? deps.audit,
              unitOfWork: null,
            });
            return transactional(input);
          })
        );
      } catch (error) {
        // Avoid infinite recursion: run() above uses unitOfWork null.
        throw error;
      }
    }

    return run();
  };
}
