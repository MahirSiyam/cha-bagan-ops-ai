/**
 * AutoInvestigateIncident — hook that connects a newly created incident to the EXISTING
 * investigation (and, optionally, planning) workflow.
 *
 * Boundaries that remain intact:
 *  - Detection stays deterministic; the LLM is only used inside investigateIncident, which
 *    already validates and persists its output (the LLM never writes incident state).
 *  - Nothing here executes remediation. Plan proposal is OFF by default; when enabled it
 *    only runs blast-radius, severity and propose (existing use cases), after which the
 *    existing safety guards (HOLD / REFUSE / ESCALATE) and approval requirements still
 *    gate any execution.
 *  - Failures are soft: they are audited and returned, never thrown into the poll loop.
 *
 * @param {{
 *   investigateIncident: (input: { incidentId: string }) => Promise<any>,
 *   runIncidentPipeline?: (input: { stages: string[], context: Record<string, unknown> }) => Promise<any>,
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   enabled?: boolean,
 *   proposePlan?: boolean,
 * }} deps
 */
export function createAutoInvestigateIncident(deps) {
  /**
   * @param {{ incidentId: string }} input
   * @returns {Promise<{ status: 'DISABLED'|'INVESTIGATED'|'FAILED', stages: string[], incidentStatus: string|null, error: string|null }>}
   */
  return async function autoInvestigateIncident(input) {
    if (deps.enabled === false) {
      return { status: 'DISABLED', stages: [], incidentStatus: null, error: null };
    }
    /** @type {string[]} */
    const stages = [];
    try {
      // Investigation window defaults to the incident's own detection timestamp.
      await deps.investigateIncident({ incidentId: input.incidentId });
      stages.push('investigate');

      let incident = await deps.incidents.findById(input.incidentId);
      if (deps.proposePlan && deps.runIncidentPipeline && incident?.status === 'ATTRIBUTED') {
        const piped = await deps.runIncidentPipeline({
          stages: ['blast', 'severity', 'propose'],
          context: { incidentId: input.incidentId },
        });
        stages.push(...piped.completed);
        incident = await deps.incidents.findById(input.incidentId);
      }
      return {
        status: 'INVESTIGATED',
        stages,
        incidentStatus: incident?.status ?? null,
        error: null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        await deps.audit?.append({
          incidentId: input.incidentId,
          eventType: 'incident.auto_investigation_failed',
          actorId: null,
          actorLabel: 'telemetry-poll-worker',
          entityType: 'incident',
          entityId: input.incidentId,
          note: `Automatic investigation did not complete: ${message}`,
          beforeState: null,
          afterState: { stages },
        });
      } catch {
        // audit failure must not mask the original soft failure
      }
      return { status: 'FAILED', stages, incidentStatus: null, error: message };
    }
  };
}
