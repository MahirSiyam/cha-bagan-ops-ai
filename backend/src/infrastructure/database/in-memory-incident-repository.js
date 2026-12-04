/**
 * In-memory fallback when DATABASE_URL is unset.
 * @returns {import('../../application/ports/out/incident-repository.js').IncidentRepository}
 */
export function createInMemoryIncidentRepository() {
  /** @type {Map<string, import('../../application/ports/out/incident-repository.js').IncidentRecord>} */
  const store = new Map();

  return {
    async findById(id) {
      return store.get(id) ?? null;
    },
    async findOpenByFingerprint(runId, fingerprint) {
      for (const incident of store.values()) {
        if (
          incident.runId === runId &&
          incident.fingerprint === fingerprint &&
          incident.status !== 'RESOLVED'
        ) {
          return incident;
        }
      }
      return null;
    },
    async save(incident) {
      store.set(incident.id, incident);
      return incident;
    },
    async list(filter = {}) {
      return [...store.values()].filter((item) => {
        if (filter.runId && item.runId !== filter.runId) return false;
        if (filter.status && item.status !== filter.status) return false;
        if (filter.serviceId && item.serviceId !== filter.serviceId) return false;
        return true;
      });
    },
  };
}
