/**
 * @returns {import('../../application/ports/out/incident-detection-repository.js').IncidentDetectionRepository}
 */
export function createInMemoryIncidentDetectionRepository() {
  /** @type {Map<string, any>} */
  const store = new Map();
  let seq = 0;
  return {
    async record(record) {
      const key = `${record.incidentId}|${record.bucketKey}`;
      const existing = store.get(key);
      const saved = {
        ...record,
        id: existing?.id ?? `det-${++seq}`,
        detectedAt:
          existing && Date.parse(existing.detectedAt) > Date.parse(record.detectedAt)
            ? existing.detectedAt
            : record.detectedAt,
      };
      store.set(key, saved);
      return saved;
    },
    async listByIncident(incidentId, options = {}) {
      return [...store.values()]
        .filter((d) => d.incidentId === incidentId)
        .sort((a, b) => Date.parse(b.detectedAt) - Date.parse(a.detectedAt))
        .slice(0, options.limit ?? 50);
    },
  };
}
