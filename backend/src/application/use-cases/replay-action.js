import { createExecutionResult } from '../../domain/value-objects/execution-result.js';
import { assertIdempotencyDigestMatch } from '../../domain/commands/remediation-command.js';
import { assertIncidentAllowsExecution } from '../../domain/policies/execution-preconditions.js';
import { DomainError } from '../../domain/errors/domain-error.js';
import {
  ConflictError,
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';
import { assertPermission } from './authorize-permission.js';

/**
 * ReplayAction — authorized legitimate replay of an already-applied execution.
 * Applies no second side effect; records duplicate submission.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   executions: import('../ports/out/execution-repository.js').ExecutionRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createReplayAction(deps) {
  /**
   * @param {{
   *   incidentId: string,
   *   idempotencyKey: string,
   *   actionDigest: string,
   *   actorLabel: string,
   *   actorId?: string|null,
   *   operatorRole?: import('../../domain/value-objects/operator-role.js').OperatorRole,
   * }} input
   */
  return async function replayAction(input) {
    if (input.operatorRole) {
      assertPermission(input.operatorRole, 'EXECUTE_REMEDIATION');
    }

    if (!deps.incidents || !deps.executions) {
      throw new DependencyUnavailableError('Replay dependencies unavailable');
    }

    const incident = await deps.incidents.findById(input.incidentId);
    if (!incident) {
      throw new NotFoundError(`Incident ${input.incidentId} not found`);
    }

    assertIncidentAllowsExecution(incident.status, { replay: true });

    const existing = await deps.executions.findByIdempotencyKey(
      input.incidentId,
      input.idempotencyKey,
    );
    if (!existing) {
      throw new NotFoundError('No prior execution for idempotency key');
    }

    try {
      assertIdempotencyDigestMatch(existing.actionDigest, input.actionDigest);
    } catch (error) {
      await deps.executions.appendReplay({
        executionId: existing.id,
        submittedKey: input.idempotencyKey,
        actorLabel: input.actorLabel,
        outcome: 'KEY_CONFLICT',
        receivedAt: deps.clock.nowIso(),
      });
      if (error instanceof DomainError) {
        throw new ConflictError(error.message);
      }
      throw error;
    }

    await deps.executions.appendReplay({
      executionId: existing.id,
      submittedKey: input.idempotencyKey,
      actorLabel: input.actorLabel,
      outcome: 'SUPPRESSED',
      receivedAt: deps.clock.nowIso(),
    });

    if (deps.audit) {
      await deps.audit.append({
        incidentId: incident.id,
        eventType: 'remediation.replay_suppressed',
        actorId: input.actorId ?? null,
        actorLabel: input.actorLabel,
        entityType: 'action_execution',
        entityId: existing.id,
        note: 'Duplicate submission suppressed — original outcome preserved',
        beforeState: null,
        afterState: {
          executionId: existing.id,
          status: existing.status,
          disposition: 'SUPPRESSED',
        },
      });
    }

    return createExecutionResult({
      executionId: existing.id,
      actionId: existing.actionId,
      incidentId: existing.incidentId,
      idempotencyKey: existing.idempotencyKey,
      actionDigest: existing.actionDigest,
      status: /** @type {any} */ (existing.status),
      replay: true,
      disposition: 'SUPPRESSED',
      beforeState: existing.beforeState,
      afterState: existing.afterState,
      outcome: existing.outcome,
      evidenceIds: [],
      safetyCheckId: existing.safetyCheckId,
      approvalId: existing.approvalId,
      message: 'Safe replay — original side effect and outcome preserved',
    });
  };
}
