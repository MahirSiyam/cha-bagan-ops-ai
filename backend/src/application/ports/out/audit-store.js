/**
 * Output port: durable audit append-only records (ops.audit_events).
 * Not full Event Sourcing; supports transactional outbox pairing later.
 *
 * @typedef {object} AuditRecord
 * @property {string|number} id
 * @property {string|null} incidentId
 * @property {string} eventType
 * @property {string|null} actorId
 * @property {string} actorLabel
 * @property {string} entityType
 * @property {string} entityId
 * @property {string} note
 * @property {unknown} beforeState
 * @property {unknown} afterState
 * @property {string} occurredAt
 *
 * @typedef {object} AuditStore
 * @property {(record: Omit<AuditRecord, 'id'|'occurredAt'> & { id?: string|number, occurredAt?: string }) => Promise<AuditRecord>} append
 * @property {(incidentId: string) => Promise<AuditRecord[]>} listByIncident
 * @property {(aggregateId: string) => Promise<AuditRecord[]>} listByAggregate
 */

export {};
