import { DependencyUnavailableError } from '../../domain/errors/http-domain-error.js';

/**
 * ListIncidents — dashboard/API remains readable without live monitored-service telemetry.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 * }} deps
 */
export function createListIncidents(deps) {
  /**
   * @param {{
   *   runId?: string,
   *   status?: string,
   *   serviceId?: string,
   * }} [filter]
   */
  return async function listIncidents(filter = {}) {
    if (!deps.incidents) {
      throw new DependencyUnavailableError('Incident store unavailable');
    }
    const items = await deps.incidents.list(filter);
    return {
      incidents: items,
      liveTelemetryRequired: false,
      readableWhenMonitoredServiceDown: true,
    };
  };
}
