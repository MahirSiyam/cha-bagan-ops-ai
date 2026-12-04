import { randomUUID } from 'node:crypto';
import { assertPermission } from './authorize-permission.js';
import { allowsHumanClosure } from '../../domain/policies/incident-lifecycle.js';
import { createIncidentTransitionService } from '../services/incident-transition.service.js';
import {
  ConflictError,
  DependencyUnavailableError,
  ForbiddenError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * CloseIncident — human-confirmed closure with fresh PASSED verification.
 * Writes closure + state transition + audit in one UnitOfWork when provided.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   verifications: import('../ports/out/verification-repository.js').VerificationRepository,
 *   closures: import('../ports/out/closure-repository.js').ClosureRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   unitOfWork?: import('../ports/out/unit-of-work.js').UnitOfWork | null,
 *   clock: import('../ports/out/clock.js').Clock,
 *   maxVerificationAgeMs?: number,
 * }} deps
 */
export function createCloseIncident(deps) {
  const maxVerificationAgeMs = deps.maxVerificationAgeMs ?? 30 * 60_000;

  /**
   * @param {{
   *   operatorRole: import('../../domain/value-objects/operator-role.js').OperatorRole,
   *   operatorId: string,
   *   incidentId: string,
   *   verificationId: string,
   *   rationale: string,
   *   budgetConsumedFailures: number,
   *   budgetConsumedPercent?: number|null,
   *   budgetBasis: 'MEASURED'|'ESTIMATED'|'NOT_APPLICABLE',
   * }} input
   */
  return async function closeIncident(input) {
    assertPermission(input.operatorRole, 'CLOSE_INCIDENT');

    if (!input.rationale?.trim()) {
      throw new ForbiddenError('Closure rationale is required');
    }
    if (
      input.budgetConsumedFailures == null ||
      input.budgetConsumedFailures < 0
    ) {
      throw new ForbiddenError('Incident-specific error budget consumption is required');
    }

    const run = async (ctx) => {
      const incidents = ctx.incidents ?? deps.incidents;
      const verifications = ctx.verifications ?? deps.verifications;
      const closures = ctx.closures ?? deps.closures;
      const audit = ctx.audit ?? deps.audit;
      const clock = deps.clock;

      if (!incidents || !verifications || !closures) {
        throw new DependencyUnavailableError('Closure dependencies unavailable');
      }

      const incident = await incidents.findById(input.incidentId);
      if (!incident) {
        throw new NotFoundError(`Incident ${input.incidentId} not found`);
      }
      if (!allowsHumanClosure(incident.status)) {
        throw new ConflictError(
          `Incident must be VERIFYING to close (current: ${incident.status})`,
        );
      }

      const list = await verifications.listByIncident(incident.id);
      const verification = list.find((v) => v.id === input.verificationId);
      if (!verification) {
        throw new NotFoundError(`Verification ${input.verificationId} not found`);
      }
      if (verification.result !== 'PASSED' || !verification.symptomResolved) {
        throw new ConflictError('Closure requires a fresh successful verification');
      }

      const verifiedAtMs = Date.parse(verification.verifiedAt);
      const statusEnteredMs = Date.parse(incident.statusEnteredAt);
      const nowMs = Date.parse(clock.nowIso());
      if (verifiedAtMs < statusEnteredMs) {
        throw new ConflictError(
          'Verification is not fresh for the current VERIFYING period',
        );
      }
      if (nowMs - verifiedAtMs > maxVerificationAgeMs) {
        throw new ConflictError('Verification is too old — re-verify before closure');
      }
      const later = list.some(
        (v) => Date.parse(v.verifiedAt) > verifiedAtMs,
      );
      if (later) {
        throw new ConflictError(
          'A newer verification exists — close against the latest PASSED verification',
        );
      }

      const existingClosure = await closures.findByVerification(verification.id);
      if (existingClosure) {
        throw new ConflictError('Verification already used for closure');
      }

      const closedAt = clock.nowIso();
      const closure = await closures.append({
        id: randomUUID(),
        incidentId: incident.id,
        verificationId: verification.id,
        closedBy: input.operatorId,
        rationale: input.rationale.trim(),
        budgetConsumedFailures: input.budgetConsumedFailures,
        budgetConsumedPercent: input.budgetConsumedPercent ?? null,
        budgetBasis: input.budgetBasis,
        closedAt,
      });

      const transitionService = createIncidentTransitionService({
        incidents,
        audit,
        clock,
      });
      const { incident: resolved } = await transitionService.transition({
        incidentId: incident.id,
        toStatus: 'RESOLVED',
        decisionStatus: 'CONFIRMED',
        actorId: input.operatorId,
        actorLabel: input.operatorRole,
        note: input.rationale.trim(),
        metadata: { closureId: closure.id, verificationId: verification.id },
      });

      if (audit) {
        await audit.append({
          incidentId: incident.id,
          eventType: 'incident.closed',
          actorId: input.operatorId,
          actorLabel: input.operatorRole,
          entityType: 'incident_closure',
          entityId: closure.id,
          note: input.rationale.trim(),
          beforeState: { status: 'VERIFYING' },
          afterState: {
            status: 'RESOLVED',
            closureId: closure.id,
            budgetConsumedFailures: input.budgetConsumedFailures,
            budgetBasis: input.budgetBasis,
          },
        });
      }

      return { incident: resolved, closure, verification };
    };

    if (deps.unitOfWork) {
      return /** @type {Awaited<ReturnType<typeof run>>} */ (
        await deps.unitOfWork.run((ctx) => run(ctx))
      );
    }
    return run({});
  };
}
