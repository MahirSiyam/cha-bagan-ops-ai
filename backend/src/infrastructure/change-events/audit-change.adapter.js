import { toUtcIso } from '../../domain/value-objects/time.js';

/**
 * Change events derived from already-trusted audit history (not OTel).
 * @param {{
 *   auditStore: import('../../application/ports/out/audit-store.js').AuditStore | null,
 * }} options
 * @returns {import('../../application/ports/out/change-event.js').ChangeEvent}
 */
export function createAuditChangeAdapter(options) {
  return {
    async listChanges(query) {
      if (!options.auditStore) {
        return [];
      }
      // Audit store is incident-keyed; without incident id return empty rather than invent.
      if (!query.incidentId) {
        return [];
      }
      const records = await options.auditStore.listByIncident(query.incidentId);
      return records
        .filter((record) => record.occurredAt >= query.from && record.occurredAt <= query.to)
        .map((record) => ({
          id: String(record.id),
          service: query.service,
          type: 'AUDIT',
          timestamp: toUtcIso(record.occurredAt),
          summary: record.note,
          metadata: {
            eventType: record.eventType,
            entityType: record.entityType,
            entityId: record.entityId,
            actorLabel: record.actorLabel,
            beforeState: record.beforeState,
            afterState: record.afterState,
          },
        }));
    },
  };
}
