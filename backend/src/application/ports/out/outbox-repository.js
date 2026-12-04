/**
 * Transactional outbox for durable external dispatch (not full Event Sourcing).
 *
 * @typedef {object} OutboxEvent
 * @property {string} id
 * @property {string} eventType
 * @property {string} aggregateId
 * @property {string} dedupeKey
 * @property {Record<string, unknown>} payload
 * @property {'PENDING'|'PROCESSING'|'DONE'|'FAILED'} status
 * @property {number} attempts
 * @property {string} availableAt
 * @property {string|null} lockedUntil
 * @property {string} createdAt
 * @property {string|null} processedAt
 *
 * @typedef {object} OutboxRepository
 * @property {(event: Omit<OutboxEvent, 'id'|'createdAt'|'attempts'|'status'|'availableAt'|'lockedUntil'|'processedAt'> & { id?: string, status?: string, attempts?: number, availableAt?: string, lockedUntil?: string|null, processedAt?: string|null, createdAt?: string }) => Promise<OutboxEvent>} enqueue
 * @property {(options: { workerId: string, limit?: number, leaseMs?: number, nowIso?: string }) => Promise<OutboxEvent[]>} claim
 * @property {(id: string, patch: { status: string, attempts?: number, availableAt?: string, lockedUntil?: string|null, processedAt?: string|null }) => Promise<OutboxEvent|null>} update
 * @property {(id: string) => Promise<OutboxEvent|null>} findById
 * @property {(dedupeKey: string) => Promise<OutboxEvent|null>} findByDedupeKey
 */

export {};
