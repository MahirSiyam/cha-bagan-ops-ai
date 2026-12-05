import { randomUUID } from 'node:crypto';

/**
 * @returns {import('../../application/ports/out/evidence-investigation-repository.js').EvidenceInvestigationRepository}
 */
export function createInMemoryEvidenceInvestigationRepository() {
  /** @type {Map<string, any>} */
  const investigations = new Map();
  /** @type {Map<string, any>} */
  const queries = new Map();
  /** @type {Map<string, any[]>} */
  const correlations = new Map();
  /** @type {Map<string, any[]>} */
  const gaps = new Map();
  /** @type {Map<string, any>} */
  const bundles = new Map();
  /** @type {Map<string, Set<string>>} */
  const incidentEvidence = new Map();

  return {
    async saveInvestigation(row) {
      const record = {
        ...row,
        createdAt: row.createdAt ?? new Date().toISOString(),
        updatedAt: row.updatedAt ?? new Date().toISOString(),
      };
      investigations.set(record.id, record);
      return record;
    },
    async findInvestigationById(id) {
      return investigations.get(id) ?? null;
    },
    async findLatestInvestigation(incidentId) {
      return (
        [...investigations.values()]
          .filter((r) => r.incidentId === incidentId)
          .sort((a, b) => b.version - a.version)[0] ?? null
      );
    },
    async updateInvestigation(patch) {
      const current = investigations.get(patch.id);
      if (!current) throw new Error(`Investigation ${patch.id} not found`);
      const next = {
        ...current,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      investigations.set(patch.id, next);
      return next;
    },
    async saveQuery(row) {
      const record = {
        id: row.id ?? randomUUID(),
        ...row,
        executedAt: row.executedAt ?? new Date().toISOString(),
        evidenceIds: row.evidenceIds ?? [],
        metadata: row.metadata ?? {},
      };
      queries.set(record.id, record);
      return record;
    },
    async listQueries(investigationId) {
      return [...queries.values()]
        .filter((q) => q.investigationId === investigationId)
        .sort((a, b) => String(a.executedAt).localeCompare(String(b.executedAt)));
    },
    async findQueryById(queryId) {
      return queries.get(queryId) ?? null;
    },
    async saveCorrelations(rows) {
      /** @type {any[]} */
      const saved = [];
      for (const row of rows) {
        const list = correlations.get(row.investigationId) ?? [];
        const key = [
          row.relationshipType,
          row.sourceNodeId,
          row.targetNodeId,
          row.correlationMethod,
        ].join('|');
        if (list.some((r) => [
          r.relationshipType,
          r.sourceNodeId,
          r.targetNodeId,
          r.correlationMethod,
        ].join('|') === key)) {
          continue;
        }
        const record = {
          id: randomUUID(),
          ...row,
          createdAt: new Date().toISOString(),
        };
        list.push(record);
        correlations.set(row.investigationId, list);
        saved.push(record);
      }
      return saved;
    },
    async listCorrelations(investigationId) {
      return correlations.get(investigationId) ?? [];
    },
    async saveGaps(rows) {
      /** @type {any[]} */
      const saved = [];
      for (const row of rows) {
        const list = gaps.get(row.investigationId) ?? [];
        const record = {
          id: randomUUID(),
          reviewStatus: 'OPEN',
          ...row,
          createdAt: new Date().toISOString(),
        };
        list.push(record);
        gaps.set(row.investigationId, list);
        saved.push(record);
      }
      return saved;
    },
    async listGaps(investigationId) {
      return gaps.get(investigationId) ?? [];
    },
    async saveBundle(row) {
      const record = {
        id: row.id ?? randomUUID(),
        ...row,
        createdAt: row.createdAt ?? new Date().toISOString(),
      };
      bundles.set(record.id, record);
      return record;
    },
    async listBundles(incidentId, opts = {}) {
      const limitRaw = Number(opts.limit);
      const limit =
        Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 50) : 10;
      return [...bundles.values()]
        .filter((b) => b.incidentId === incidentId)
        .sort((a, b) => b.version - a.version)
        .slice(0, limit);
    },
    async findLatestBundle(incidentId) {
      const [latest] = await this.listBundles(incidentId, { limit: 1 });
      return latest ?? null;
    },
    async findBundleById(bundleId) {
      return bundles.get(bundleId) ?? null;
    },
    async linkIncidentEvidence(input) {
      const key = input.incidentId;
      const set = incidentEvidence.get(key) ?? new Set();
      for (const id of input.evidenceIds) set.add(id);
      incidentEvidence.set(key, set);
    },
  };
}
