/**
 * Initialization stub satisfying the IncidentCommand input-port shape.
 * Not R1–R6 business logic — returns a neutral acknowledgment only.
 *
 * @returns {import('../ports/in/incident-command.js').IncidentCommand}
 */
export function createNoopIncidentCommand() {
  return async (input) => ({
    incidentId: input.incidentId,
    status: 'accepted',
    eventsEmitted: [],
  });
}
