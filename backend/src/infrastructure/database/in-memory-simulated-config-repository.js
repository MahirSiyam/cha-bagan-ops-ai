import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * @returns {import('../../application/ports/out/simulated-config-repository.js').SimulatedConfigRepository}
 */
export function createInMemorySimulatedConfigRepository() {
  /** @type {Map<string, import('../../application/ports/out/simulated-config-repository.js').SimulatedConfigRow>} */
  const store = new Map();

  function key(runId, objectId, fieldPath) {
    return `${runId}::${objectId}::${fieldPath}`;
  }

  return {
    async find(runId, objectId, fieldPath) {
      return store.get(key(runId, objectId, fieldPath)) ?? null;
    },

    async listByRun(runId, objectId) {
      return [...store.values()].filter(
        (row) =>
          row.runId === runId && (!objectId || row.objectId === objectId),
      );
    },

    async upsert(row) {
      const k = key(row.runId, row.objectId, row.fieldPath);
      const existing = store.get(k);
      if (
        existing &&
        row.expectedVersion != null &&
        existing.version !== row.expectedVersion
      ) {
        throw new ConflictError(
          `Stale configuration version: expected ${row.expectedVersion}, found ${existing.version}`,
        );
      }
      const saved = {
        runId: row.runId,
        objectId: row.objectId,
        fieldPath: row.fieldPath,
        value: row.value,
        version: existing ? existing.version + 1 : 1,
        updatedAt: row.updatedAt ?? new Date().toISOString(),
      };
      store.set(k, saved);
      return saved;
    },
  };
}
