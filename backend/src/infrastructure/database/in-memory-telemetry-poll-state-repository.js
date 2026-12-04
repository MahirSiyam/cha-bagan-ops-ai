/**
 * In-memory TelemetryPollStateRepository (tests / DB-less development).
 * Same semantics as the Postgres adapter: monotonic watermarks, expiring leases.
 *
 * @returns {import('../../application/ports/out/telemetry-poll-state-repository.js').TelemetryPollStateRepository}
 */
export function createInMemoryTelemetryPollStateRepository() {
  const checkpoints = new Map();
  /** @type {Map<string, any>} */
  const executions = new Map();
  const health = new Map();
  const leases = new Map();
  let seq = 0;

  return {
    async getCheckpoint(runId, serviceId, source) {
      return checkpoints.get(`${runId}|${serviceId}|${source}`) ?? null;
    },
    async saveCheckpoint(c) {
      const key = `${c.runId}|${c.serviceId}|${c.source}`;
      const existing = checkpoints.get(key);
      const watermark =
        existing && Date.parse(existing.watermark) > Date.parse(c.watermark)
          ? existing.watermark
          : new Date(c.watermark).toISOString();
      const saved = {
        runId: c.runId,
        serviceId: c.serviceId,
        source: c.source,
        watermark,
        firstSampleAt: existing?.firstSampleAt ?? c.firstSampleAt ?? null,
        lastSuccessAt: new Date().toISOString(),
      };
      checkpoints.set(key, saved);
      return saved;
    },
    async startExecution(e) {
      const saved = { ...e, id: `exec-${++seq}`, finishedAt: null };
      executions.set(saved.id, saved);
      return saved;
    },
    async failOrphanedExecutions(runId, serviceId, reason) {
      let n = 0;
      for (const [id, e] of executions) {
        if (e.runId === runId && e.serviceId === serviceId && e.status === 'RUNNING' && !e.finishedAt) {
          executions.set(id, { ...e, status: 'FAILED', error: reason, finishedAt: new Date().toISOString() });
          n += 1;
        }
      }
      return n;
    },
    async finishExecution(id, patch) {
      const current = executions.get(id);
      if (!current) throw new Error(`poll execution not found: ${id}`);
      const next = {
        ...current,
        ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
        finishedAt: patch.finishedAt ?? new Date().toISOString(),
      };
      executions.set(id, next);
      return next;
    },
    async listExecutions(filter = {}) {
      return [...executions.values()]
        .filter((e) => (!filter.runId || e.runId === filter.runId) && (!filter.serviceId || e.serviceId === filter.serviceId))
        .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt) || Number(b.id.slice(5)) - Number(a.id.slice(5)))
        .slice(0, filter.limit ?? 50);
    },
    async recordSourceHealth(r) {
      const prev = health.get(r.source);
      const saved = {
        source: r.source,
        status: r.ok ? 'UP' : 'DOWN',
        lastCheckedAt: r.at,
        lastSuccessAt: r.ok ? r.at : (prev?.lastSuccessAt ?? null),
        lastError: r.ok ? null : (r.error ?? 'unavailable'),
        consecutiveFailures: r.ok ? 0 : (prev?.consecutiveFailures ?? 0) + 1,
        latencyMs: r.latencyMs ?? null,
      };
      health.set(r.source, saved);
      return saved;
    },
    async listSourceHealth() {
      return [...health.values()];
    },
    async tryAcquireLease(l) {
      const nowMs = Date.parse(l.now);
      const existing = leases.get(l.key);
      if (existing && existing.expiresAt > nowMs && existing.holder !== l.holder) return false;
      leases.set(l.key, { holder: l.holder, expiresAt: nowMs + l.ttlMs });
      return true;
    },
    async releaseLease(l) {
      const existing = leases.get(l.key);
      if (existing?.holder === l.holder) leases.delete(l.key);
    },
  };
}
