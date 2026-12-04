import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * GetIncidentHistory — platform availability: incident API/history remains readable
 * when monitored services or live telemetry are completely unavailable.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   verifications?: import('../ports/out/verification-repository.js').VerificationRepository | null,
 *   closures?: import('../ports/out/closure-repository.js').ClosureRepository | null,
 *   executions?: import('../ports/out/execution-repository.js').ExecutionRepository | null,
 *   attributions?: import('../ports/out/attribution-repository.js').AttributionRepository | null,
 *   remediation?: import('../ports/out/remediation-repository.js').RemediationRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 * }} deps
 */
export function createGetIncidentHistory(deps) {
  /**
   * @param {{ incidentId: string }} input
   */
  return async function getIncidentHistory(input) {
    if (!deps.incidents) {
      throw new DependencyUnavailableError('Incident store unavailable');
    }

    const incident = await deps.incidents.findById(input.incidentId);
    if (!incident) {
      throw new NotFoundError(`Incident ${input.incidentId} not found`);
    }

    const soft = async (fn, fallback) => {
      try {
        return await fn();
      } catch {
        return fallback;
      }
    };

    const [
      verifications,
      closures,
      executions,
      attributions,
      plans,
      auditEvents,
    ] = await Promise.all([
      soft(() => deps.verifications?.listByIncident(incident.id) ?? [], []),
      soft(() => deps.closures?.listByIncident(incident.id) ?? [], []),
      soft(() => deps.executions?.listByIncident(incident.id) ?? [], []),
      soft(() => deps.attributions?.listByIncident(incident.id) ?? [], []),
      soft(() => deps.remediation?.listPlansByIncident(incident.id) ?? [], []),
      soft(() => deps.audit?.listByIncident(incident.id) ?? [], []),
    ]);

    return {
      incident,
      verifications,
      closures,
      executions,
      attributions,
      plans,
      auditEvents,
      // Explicit: history does not require live telemetry health.
      liveTelemetryRequired: false,
      readableWhenMonitoredServiceDown: true,
    };
  };
}
