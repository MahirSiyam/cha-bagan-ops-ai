import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * In-memory fallback when DATABASE_URL is unset.
 * Mirrors the DB unique partial index `one_open_incident_fingerprint`.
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
    async findLatestByFingerprint(runId, fingerprint) {
      const matches = [...store.values()].filter(
        (i) => i.runId === runId && i.fingerprint === fingerprint,
      );
      matches.sort((a, b) => Date.parse(b.detectedAt) - Date.parse(a.detectedAt));
      return matches[0] ?? null;
    },
    async save(incident) {
      if (!store.has(incident.id) && incident.status !== 'RESOLVED') {
        for (const other of store.values()) {
          if (
            other.runId === incident.runId &&
            other.fingerprint === incident.fingerprint &&
            other.status !== 'RESOLVED'
          ) {
            throw new ConflictError(
              'Unique constraint violated: one_open_incident_fingerprint',
            );
          }
        }
      }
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
