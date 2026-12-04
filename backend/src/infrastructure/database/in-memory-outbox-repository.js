import { randomUUID } from 'node:crypto';
import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * @returns {import('../../application/ports/out/outbox-repository.js').OutboxRepository}
 */
export function createInMemoryOutboxRepository() {
  /** @type {Map<string, import('../../application/ports/out/outbox-repository.js').OutboxEvent>} */
  const byId = new Map();
  /** @type {Map<string, string>} */
  const byDedupe = new Map();

  return {
    async enqueue(event) {
      if (byDedupe.has(event.dedupeKey)) {
        throw new ConflictError(
          'Unique constraint violated: outbox_events_dedupe_key_key',
        );
      }
      const id = event.id ?? randomUUID();
      const saved = {
        id,
        eventType: event.eventType,
        aggregateId: event.aggregateId,
        dedupeKey: event.dedupeKey,
        payload: event.payload,
        status: /** @type {any} */ (event.status ?? 'PENDING'),
        attempts: event.attempts ?? 0,
        availableAt: event.availableAt ?? new Date().toISOString(),
        lockedUntil: event.lockedUntil ?? null,
        createdAt: event.createdAt ?? new Date().toISOString(),
        processedAt: event.processedAt ?? null,
      };
      byId.set(id, saved);
      byDedupe.set(saved.dedupeKey, id);
      return saved;
    },

    async findById(id) {
      return byId.get(id) ?? null;
    },

    async findByDedupeKey(dedupeKey) {
      const id = byDedupe.get(dedupeKey);
      return id ? byId.get(id) ?? null : null;
    },

    async claim(options) {
      const now = Date.parse(options.nowIso ?? new Date().toISOString());
      const leaseMs = options.leaseMs ?? 30_000;
      const limit = options.limit ?? 10;
      /** @type {import('../../application/ports/out/outbox-repository.js').OutboxEvent[]} */
      const claimed = [];

      const ready = [...byId.values()]
        .filter((e) => {
          if (!['PENDING', 'PROCESSING'].includes(e.status)) return false;
          if (Date.parse(e.availableAt) > now) return false;
          if (
            e.status === 'PROCESSING' &&
            e.lockedUntil &&
            Date.parse(e.lockedUntil) > now
          ) {
            return false;
          }
          return true;
        })
        .sort((a, b) => String(a.availableAt).localeCompare(String(b.availableAt)));

      for (const event of ready) {
        if (claimed.length >= limit) break;
        const updated = {
          ...event,
          status: /** @type {const} */ ('PROCESSING'),
          attempts: event.attempts + 1,
          lockedUntil: new Date(now + leaseMs).toISOString(),
        };
        byId.set(event.id, updated);
        claimed.push(updated);
      }
      return claimed;
    },

    async update(id, patch) {
      const existing = byId.get(id);
      if (!existing) return null;
      const updated = { ...existing, ...patch };
      byId.set(id, updated);
      return updated;
    },
  };
}
