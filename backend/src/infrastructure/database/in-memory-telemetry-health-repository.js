import { randomUUID } from 'node:crypto';

/**
 * @returns {import('../../application/ports/out/telemetry-health.js').TelemetryHealthRepository}
 */
export function createInMemoryTelemetryHealthRepository() {
  /** @type {any[]} */
  const snapshots = [];
  /** @type {any[]} */
  const qualityEvents = [];
  /** @type {any[]} */
  const gaps = [];
  /** @type {any[]} */
  const collectionRuns = [];
  /** @type {Map<string, { watermark: string, firstSampleAt: string|null }>} */
  const checkpoints = new Map();

  const ck = (runId, source, serviceId = '*') => `${runId}|${source}|${serviceId}`;

  return {
    async saveSnapshot(snapshot) {
      const row = { id: randomUUID(), ...snapshot };
      snapshots.unshift(row);
      return row;
    },
    async listSnapshots(limit = 50) {
      return snapshots.slice(0, limit);
    },
    async latestSnapshot() {
      return snapshots[0] ?? null;
    },
    async appendQualityEvent(event) {
      const row = { id: event.id ?? randomUUID(), details: {}, ...event };
      qualityEvents.unshift(row);
      return row;
    },
    async listQualityEvents(filter = {}) {
      let rows = qualityEvents;
      if (filter.code) rows = rows.filter((e) => e.code === filter.code);
      if (filter.runId) rows = rows.filter((e) => e.runId === filter.runId);
      return rows.slice(0, filter.limit ?? 100);
    },
    async recordGap(gap) {
      const row = {
        id: gap.id ?? randomUUID(),
        permanent: gap.permanent !== false,
        createdAt: new Date().toISOString(),
        ...gap,
      };
      gaps.unshift(row);
      return row;
    },
    async listGaps(filter = {}) {
      let rows = gaps;
      if (filter.runId) rows = rows.filter((g) => g.runId === filter.runId);
      if (filter.source) rows = rows.filter((g) => g.source === filter.source);
      return rows.slice(0, filter.limit ?? 100);
    },
    async saveCollectionRun(row) {
      const saved = { id: row.id ?? randomUUID(), reasons: row.reasons ?? [], ...row };
      collectionRuns.unshift(saved);
      return saved;
    },
    async listCollectionRuns(limit = 50) {
      return collectionRuns.slice(0, limit);
    },
    async upsertCheckpoint(key, watermark, sampleAt = null) {
      const id = ck(key.runId, key.source, key.serviceId ?? '*');
      const prev = checkpoints.get(id);
      const first = prev?.firstSampleAt ?? sampleAt ?? watermark;
      const nextWatermark =
        prev && Date.parse(prev.watermark) > Date.parse(watermark) ? prev.watermark : watermark;
      checkpoints.set(id, { watermark: nextWatermark, firstSampleAt: first });
    },
    async getCheckpoint(key) {
      return checkpoints.get(ck(key.runId, key.source, key.serviceId ?? '*')) ?? null;
    },
  };
}
