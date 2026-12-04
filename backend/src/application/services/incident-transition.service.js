import {
  assertDecisionStatus,
  assertTransition,
  transitionPath,
} from '../../domain/policies/incident-lifecycle.js';

/**
 * Central application transition service — single place to advance processing
 * status (and optionally decision_status) with audit events.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createIncidentTransitionService(deps) {
  return {
    /**
     * @param {{
     *   incidentId: string,
     *   toStatus: string,
     *   decisionStatus?: string,
     *   actorId?: string|null,
     *   actorLabel?: string,
     *   note?: string,
     *   metadata?: Record<string, unknown>,
     * }} input
     */
    async transition(input) {
      const incident = await deps.incidents.findById(input.incidentId);
      if (!incident) {
        const err = new Error(`Incident ${input.incidentId} not found`);
        /** @type {any} */ (err).code = 'NOT_FOUND';
        throw err;
      }

      const path = transitionPath(incident.status, input.toStatus);
      let current = incident;
      /** @type {string[]} */
      const applied = [];
      let previousStatus = incident.status;
      const previousDecision = incident.decisionStatus;

      for (const step of path) {
        assertTransition(current.status, step);
        const now = deps.clock.nowIso();
        current = await deps.incidents.save({
          ...current,
          status: step,
          statusEnteredAt: now,
          updatedAt: now,
          version: current.version + 1,
        });
        applied.push(step);

        if (deps.audit) {
          await deps.audit.append({
            incidentId: current.id,
            eventType: 'incident.status_transition',
            actorId: input.actorId ?? null,
            actorLabel: input.actorLabel ?? 'transition-service',
            entityType: 'incident',
            entityId: current.id,
            note: input.note ?? `${previousStatus} → ${step}`,
            beforeState: { status: previousStatus, via: applied.slice(0, -1) },
            afterState: {
              status: step,
              metadata: input.metadata ?? null,
            },
          });
        }
        previousStatus = step;
      }

      if (input.decisionStatus) {
        assertDecisionStatus(current.decisionStatus, input.decisionStatus);
        if (current.decisionStatus !== input.decisionStatus) {
          const now = deps.clock.nowIso();
          current = await deps.incidents.save({
            ...current,
            decisionStatus: input.decisionStatus,
            updatedAt: now,
            version: current.version + 1,
          });
          if (deps.audit) {
            await deps.audit.append({
              incidentId: current.id,
              eventType: 'incident.decision_status_changed',
              actorId: input.actorId ?? null,
              actorLabel: input.actorLabel ?? 'transition-service',
              entityType: 'incident',
              entityId: current.id,
              note: `decision_status → ${input.decisionStatus}`,
              beforeState: { decisionStatus: previousDecision },
              afterState: { decisionStatus: input.decisionStatus },
            });
          }
        }
      }

      return { incident: current, transitions: applied };
    },
  };
}
