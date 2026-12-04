import { randomUUID } from 'node:crypto';

/**
 * @returns {import('../../application/ports/out/attribution-repository.js').AttributionRepository}
 */
export function createInMemoryAttributionRepository() {
  /** @type {Map<string, import('../../application/ports/out/attribution-repository.js').AttributionRecord>} */
  const store = new Map();

  return {
    async findById(id) {
      return store.get(id) ?? null;
    },
    async listByIncident(incidentId) {
      return [...store.values()].filter((item) => item.incidentId === incidentId);
    },
    async save(record) {
      const id = record.id ?? randomUUID();
      const saved = {
        ...record,
        id,
        createdAt: record.createdAt ?? new Date().toISOString(),
      };
      store.set(id, saved);
      return saved;
    },
  };
}
