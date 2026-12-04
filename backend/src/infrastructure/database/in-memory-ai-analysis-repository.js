import { randomUUID } from 'node:crypto';

/**
 * @returns {import('../../application/ports/out/ai-analysis-repository.js').AiAnalysisRepository}
 */
export function createInMemoryAiAnalysisRepository() {
  /** @type {Map<string, import('../../application/ports/out/ai-analysis-repository.js').AiAnalysisRun>} */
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
      const saved = { ...record, id };
      store.set(id, saved);
      return saved;
    },
  };
}
