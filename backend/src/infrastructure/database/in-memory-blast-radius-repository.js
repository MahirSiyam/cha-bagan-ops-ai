import { randomUUID } from 'node:crypto';

/**
 * @returns {import('../../application/ports/out/blast-radius-repository.js').BlastRadiusRepository}
 */
export function createInMemoryBlastRadiusRepository() {
  /** @type {Map<string, import('../../application/ports/out/blast-radius-repository.js').BlastRadiusAssessmentRecord>} */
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
