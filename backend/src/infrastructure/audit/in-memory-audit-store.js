/**
 * @param {{ clock: import('../../application/ports/out/clock.js').Clock }} deps
 * @returns {import('../../application/ports/out/audit-store.js').AuditStore}
 */
export function createInMemoryAuditStore({ clock }) {
  /** @type {import('../../application/ports/out/audit-store.js').AuditRecord[]} */
  const records = [];
  let seq = 0;

  return {
    async append(record) {
      const saved = {
        id: record.id ?? ++seq,
        incidentId: record.incidentId ?? null,
        eventType: record.eventType,
        actorId: record.actorId ?? null,
        actorLabel: record.actorLabel,
        entityType: record.entityType,
        entityId: record.entityId,
        note: record.note,
        beforeState: record.beforeState ?? null,
        afterState: record.afterState ?? null,
        occurredAt: record.occurredAt ?? clock.nowIso(),
      };
      records.push(saved);
      return saved;
    },
    async listByIncident(incidentId) {
      return records.filter((item) => item.incidentId === incidentId);
    },
    async listByAggregate(aggregateId) {
      return this.listByIncident(aggregateId);
    },
  };
}
