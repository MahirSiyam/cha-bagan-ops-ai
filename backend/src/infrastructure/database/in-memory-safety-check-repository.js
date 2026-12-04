import { randomUUID } from 'node:crypto';

/**
 * @returns {import('../../application/ports/out/safety-check-repository.js').SafetyCheckRepository}
 */
export function createInMemorySafetyCheckRepository() {
  /** @type {Map<string, import('../../application/ports/out/safety-check-repository.js').SafetyCheckRecord>} */
  const store = new Map();

  return {
    async append(record) {
      const id = record.id ?? randomUUID();
      const saved = {
        ...record,
        id,
        checkedAt: record.checkedAt ?? new Date().toISOString(),
      };
      store.set(id, saved);
      return saved;
    },
    async listByAction(actionId) {
      return [...store.values()]
        .filter((r) => r.actionId === actionId)
        .sort((a, b) => String(a.checkedAt).localeCompare(String(b.checkedAt)));
    },
    async findById(id) {
      return store.get(id) ?? null;
    },
  };
}
