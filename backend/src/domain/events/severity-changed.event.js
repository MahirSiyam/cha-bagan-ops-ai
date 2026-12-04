/**
 * Domain event: incident severity changed.
 * Emitted by application use cases; persistence via audit/outbox adapters — not Event Sourcing.
 *
 * @typedef {object} SeverityChangedEvent
 * @property {'incident.severity_changed'} type
 * @property {string} incidentId
 * @property {string|null} previousSeverity
 * @property {string} severity
 * @property {string} severityReason
 * @property {object} impact
 * @property {string} occurredAt
 * @property {string|null} [assessmentId]
 */

/**
 * @param {{
 *   incidentId: string,
 *   previousSeverity: string|null,
 *   severity: string,
 *   severityReason: string,
 *   impact: object,
 *   occurredAt: string,
 *   assessmentId?: string|null,
 * }} input
 * @returns {SeverityChangedEvent}
 */
export function createSeverityChangedEvent(input) {
  return {
    type: 'incident.severity_changed',
    incidentId: input.incidentId,
    previousSeverity: input.previousSeverity ?? null,
    severity: input.severity,
    severityReason: input.severityReason,
    impact: input.impact ?? {},
    occurredAt: input.occurredAt,
    assessmentId: input.assessmentId ?? null,
  };
}
