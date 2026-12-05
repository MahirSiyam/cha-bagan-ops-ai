import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * @returns {import('../../application/ports/out/evidence-repository.js').EvidenceRepository}
 */
export function createInMemoryEvidenceRepository() {
  /** @type {Map<string, import('../../application/ports/out/evidence-repository.js').EvidenceRecord>} */
  const byId = new Map();
  /** @type {Set<string>} */
  const uniqueness = new Set();
  let seq = 0;

  return {
    async append(record) {
      const key = `${record.runId}::${record.kind}::${record.source}::${record.sourceKey}`;
      if (uniqueness.has(key)) {
        throw new ConflictError('Unique constraint violated: evidence_records_run_id_kind_source_source_key_key');
      }
      const saved = {
        ...record,
        id: record.id ?? `ev-${++seq}`,
        createdAt: record.createdAt ?? new Date().toISOString(),
      };
      uniqueness.add(key);
      byId.set(saved.id, saved);
      return saved;
    },
    async findById(id) {
      return byId.get(id) ?? null;
    },
    async listByRun(runId, filter = {}) {
      let rows = [...byId.values()].filter((item) => {
        if (item.runId !== runId) return false;
        if (filter.kind && item.kind !== filter.kind) return false;
        if (filter.serviceId && item.serviceId !== filter.serviceId) return false;
        if (filter.from && item.observedAt < filter.from) return false;
        if (filter.to && item.observedAt > filter.to) return false;
        return true;
      });
      rows.sort((a, b) => String(b.observedAt).localeCompare(String(a.observedAt)));
      if (Number.isFinite(Number(filter.limit)) && Number(filter.limit) > 0) {
        rows = rows.slice(0, Number(filter.limit));
      }
      return rows;
    },
  };
}
