import { randomUUID } from 'node:crypto';
import { assertPermission } from './authorize-permission.js';
import { createIncidentTransitionService } from '../services/incident-transition.service.js';
import {
  ConflictError,
  DependencyUnavailableError,
  ForbiddenError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * Reopen a RESOLVED incident for recurrence investigation (RESOLVED → ATTRIBUTING).
 * Preserves original closures and recovery records; records reopening rationale.
 * Optionally creates a linked recurrence incident.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   closures?: import('../ports/out/closure-repository.js').ClosureRepository | null,
 *   verifications?: import('../ports/out/verification-repository.js').VerificationRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createReopenIncident(deps) {
  const transitions = createIncidentTransitionService({
    incidents: deps.incidents,
    audit: deps.audit,
    clock: deps.clock,
  });

  /**
   * @param {{
   *   operatorRole: import('../../domain/value-objects/operator-role.js').OperatorRole,
   *   operatorId: string,
   *   incidentId: string,
   *   rationale: string,
   *   createLinkedIncident?: boolean,
   * }} input
   */
  return async function reopenIncident(input) {
    assertPermission(input.operatorRole, 'CLOSE_INCIDENT');
    if (!input.rationale?.trim()) {
      throw new ForbiddenError('Reopening rationale is required');
    }
    if (!deps.incidents) {
      throw new DependencyUnavailableError('Incident store unavailable');
    }

    const incident = await deps.incidents.findById(input.incidentId);
    if (!incident) {
      throw new NotFoundError(`Incident ${input.incidentId} not found`);
    }
    if (incident.status !== 'RESOLVED') {
      throw new ConflictError(
        `Only RESOLVED incidents can be reopened (current: ${incident.status})`,
      );
    }

    // Preserve closures — do not delete or mutate them.
    const priorClosures = deps.closures
      ? await deps.closures.listByIncident(incident.id)
      : [];
    const priorVerifications = deps.verifications
      ? await deps.verifications.listByIncident(incident.id)
      : [];

    const { incident: reopened } = await transitions.transition({
      incidentId: incident.id,
      toStatus: 'ATTRIBUTING',
      decisionStatus: 'PENDING',
      actorId: input.operatorId,
      actorLabel: input.operatorRole,
      note: input.rationale.trim(),
      metadata: {
        reopened: true,
        preservedClosures: priorClosures.map((c) => c.id),
        preservedVerifications: priorVerifications.map((v) => v.id),
      },
    });

    /** @type {import('../ports/out/incident-repository.js').IncidentRecord|null} */
    let linked = null;
    if (input.createLinkedIncident) {
      const now = deps.clock.nowIso();
      linked = await deps.incidents.save({
        id: randomUUID(),
        runId: incident.runId,
        serviceId: incident.serviceId,
        summary: `Recurrence of ${incident.id}: ${incident.summary}`,
        fingerprint: `${incident.fingerprint}:recurrence:${now}`,
        category: incident.category,
        severity: 'UNATTRIBUTED',
        severityReason: 'Recurrence pending evaluation',
        status: 'DETECTED',
        decisionStatus: 'PENDING',
        recurrenceOf: incident.id,
        detectedAt: now,
        updatedAt: now,
        statusEnteredAt: now,
        version: 1,
      });

      if (deps.audit) {
        await deps.audit.append({
          incidentId: linked.id,
          eventType: 'incident.recurrence_created',
          actorId: input.operatorId,
          actorLabel: input.operatorRole,
          entityType: 'incident',
          entityId: linked.id,
          note: input.rationale.trim(),
          beforeState: null,
          afterState: { recurrenceOf: incident.id },
        });
      }
    }

    if (deps.audit) {
      await deps.audit.append({
        incidentId: incident.id,
        eventType: 'incident.reopened',
        actorId: input.operatorId,
        actorLabel: input.operatorRole,
        entityType: 'incident',
        entityId: incident.id,
        note: input.rationale.trim(),
        beforeState: { status: 'RESOLVED', closures: priorClosures.length },
        afterState: {
          status: 'ATTRIBUTING',
          linkedIncidentId: linked?.id ?? null,
        },
      });
    }

    return {
      incident: reopened,
      linkedIncident: linked,
      preservedClosureIds: priorClosures.map((c) => c.id),
      preservedVerificationIds: priorVerifications.map((v) => v.id),
      reopenedAt: deps.clock.nowIso(),
    };
  };
}
