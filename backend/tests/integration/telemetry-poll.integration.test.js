import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgPool } from '../../src/infrastructure/database/pg-pool.js';
import { createRepositories } from '../../src/infrastructure/database/create-repositories.js';
import { query } from '../../src/infrastructure/database/sql.js';
import { ConflictError } from '../../src/domain/errors/http-domain-error.js';

/**
 * REAL PostgreSQL (Supabase) integration for the autonomous-telemetry persistence layer.
 * Skipped when DATABASE_URL is not set. Uses a throw-away LIVE scenario run and removes
 * everything it created (it connects as the database owner, which may delete).
 *
 * Requires migration 002_autonomous_telemetry.sql to be applied.
 */
const databaseUrl = process.env.DATABASE_URL;
const hasDatabase = Boolean(databaseUrl && databaseUrl.length > 0);

describe.skipIf(!hasDatabase)('telemetry poll persistence (requires DATABASE_URL)', () => {
  const pool = createPgPool({ connectionString: databaseUrl, ssl: process.env.DATABASE_SSL === 'true' });
  /** @type {ReturnType<typeof createRepositories>} */
  let repos;
  let runId = '';
  let sloConfigId = '';
  const leaseKeys = [];

  beforeAll(async () => {
    repos = createRepositories(/** @type {import('pg').Pool} */ (pool));
    const run = await repos.scenarioRuns.create({
      scenarioCode: null, source: 'LIVE', fixtureVersion: null, fixtureDigest: null,
      simulatedNow: null, status: 'COMPLETED', endedAt: new Date().toISOString(), // never a RUNNING LIVE run: a worker must not adopt it
      assumptions: { createdBy: 'integration-test' },
    });
    runId = run.id;
    const configs = await repos.sloConfigs.list({ activeOnly: true });
    sloConfigId = configs.find((c) => c.serviceId === 'payments-api').id;
  });

  afterAll(async () => {
    if (pool && runId) {
      // Best-effort cleanup. Observations / incidents / runs are append-only by design, so the
      // tests that touch them run inside a rolled-back transaction instead (see below).
      const tryExec = async (sql, params = [runId]) => {
        try {
          await query(pool, sql, params);
        } catch {
          // append-only or already gone
        }
      };
      await tryExec('delete from ops.incident_detections where run_id = $1');
      await tryExec('delete from ops.burn_evaluations where run_id = $1');
      await tryExec('delete from ops.error_budget_snapshots where run_id = $1');
      await tryExec('delete from ops.sli_evaluations where run_id = $1');
      await tryExec('delete from ops.telemetry_poll_executions where run_id = $1');
      await tryExec('delete from ops.telemetry_poll_checkpoints where run_id = $1');
      for (const key of leaseKeys) await tryExec('delete from ops.worker_leases where lease_key = $1', [key]);
    }
    if (pool) await pool.end();
  });

  /** Run `work` against repositories bound to a transaction that is always rolled back. */
  async function inRolledBackTransaction(work) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      return await work(createRepositories(client));
    } finally {
      await client.query('rollback');
      client.release();
    }
  }

  it('checkpoints are monotonic: an older watermark never moves the checkpoint back', async () => {
    const base = { runId, serviceId: 'payments-api', source: /** @type {const} */ ('LOKI') };
    await repos.pollState.saveCheckpoint({ ...base, watermark: '2026-12-05T10:05:00.000Z', firstSampleAt: null });
    await repos.pollState.saveCheckpoint({ ...base, watermark: '2026-12-05T10:01:00.000Z', firstSampleAt: null });
    const cp = await repos.pollState.getCheckpoint(runId, 'payments-api', 'LOKI');
    expect(cp.watermark).toBe('2026-12-05T10:05:00.000Z');
  });

  it('first_sample_at is write-once', async () => {
    const base = { runId, serviceId: 'payments-api', source: /** @type {const} */ ('PROMETHEUS'), watermark: '2026-12-05T10:00:00.000Z' };
    await repos.pollState.saveCheckpoint({ ...base, firstSampleAt: '2026-12-05T09:00:00.000Z' });
    await repos.pollState.saveCheckpoint({ ...base, firstSampleAt: '2026-12-05T09:30:00.000Z' });
    const cp = await repos.pollState.getCheckpoint(runId, 'payments-api', 'PROMETHEUS');
    expect(cp.firstSampleAt).toBe('2026-12-05T09:00:00.000Z');
  });

  it('lease: exactly one of many concurrent workers wins; others are refused until release/expiry', async () => {
    const key = `it-lease-${runId}`;
    leaseKeys.push(key);
    const now = new Date().toISOString();
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        repos.pollState.tryAcquireLease({ key, holder: `worker-${i}`, ttlMs: 30_000, now }),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const winner = `worker-${results.indexOf(true)}`;
    // The holder can renew; another cannot take it.
    expect(await repos.pollState.tryAcquireLease({ key, holder: winner, ttlMs: 30_000, now })).toBe(true);
    expect(await repos.pollState.tryAcquireLease({ key, holder: 'intruder', ttlMs: 30_000, now })).toBe(false);
    await repos.pollState.releaseLease({ key, holder: winner });
    expect(await repos.pollState.tryAcquireLease({ key, holder: 'intruder', ttlMs: 30_000, now })).toBe(true);
  });

  it('lease: an expired lease can be taken over', async () => {
    const key = `it-lease-expired-${runId}`;
    leaseKeys.push(key);
    const past = new Date(Date.now() - 60_000).toISOString();
    expect(await repos.pollState.tryAcquireLease({ key, holder: 'crashed', ttlMs: 1_000, now: past })).toBe(true);
    expect(await repos.pollState.tryAcquireLease({ key, holder: 'successor', ttlMs: 30_000, now: new Date().toISOString() })).toBe(true);
  });

  it('SLI evaluations in the same bucket are upserted (idempotent), a new bucket inserts', async () => {
    const record = (bucketKey, failures) => ({
      runId, sloConfigId, windowStart: '2026-12-05T10:00:00.000Z', windowEnd: '2026-12-05T10:01:00.000Z',
      source: /** @type {const} */ ('METRICS'), coverage: /** @type {const} */ ('COMPLETE'),
      observedCount: 100, eligibleCount: 100, successCount: 100 - failures, failureCount: failures,
      rawErrorRate: failures / 100, sli: 1 - failures / 100, burnRate: null,
      exclusions: {}, counterfactuals: {}, assumptions: {}, bucketKey,
    });
    const a = await repos.sloEvaluations.saveSliEvaluation(record('bucket-A', 5));
    const b = await repos.sloEvaluations.saveSliEvaluation(record('bucket-A', 7)); // same bucket, updated counts
    const c = await repos.sloEvaluations.saveSliEvaluation(record('bucket-B', 1));
    expect(b.id).toBe(a.id);
    expect(c.id).not.toBe(a.id);
    const rows = (await repos.sloEvaluations.listSliByRun(runId)).filter((r) => r.bucketKey?.startsWith('bucket-'));
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.bucketKey === 'bucket-A').failureCount).toBe(7);
  });

  it('SLI history pagination is keyset-based and newest first', async () => {
    const page1 = await repos.sloEvaluations.listSliPage(runId, { limit: 1 });
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = await repos.sloEvaluations.listSliPage(runId, { limit: 5, before: page1.nextCursor });
    expect(page2.items.every((i) => i.id !== page1.items[0].id)).toBe(true);
  });

  it('bulk observation append is idempotent per (run, observation_key)', async () => {
    const rows = ['a', 'b', 'c'].map((k) => ({
      runId, observationKey: `it-${runId}-${k}`, requestKey: null, observedAt: '2026-12-05T10:00:30.000Z',
      serviceId: 'payments-api', route: '/v1/payments', outcome: 'ERROR', statusCode: 503, attemptNumber: 1,
      isCanary: false, meshRejected: false, onEdgePath: true, latencyMs: 10, traceId: null, raw: {},
    }));
    await inRolledBackTransaction(async (tx) => {
      const first = await tx.telemetry.appendObservations(rows);
      const second = await tx.telemetry.appendObservations([...rows, { ...rows[0], observationKey: `it-${runId}-d` }]);
      expect(first).toEqual({ inserted: 3, duplicates: 0 });
      expect(second).toEqual({ inserted: 1, duplicates: 3 });
    });
  });

  it('only one OPEN incident per fingerprint per run (database-enforced dedupe)', async () => {
    const fingerprint = `it-fp-${runId}`;
    const make = (status) => ({
      id: undefined, runId, serviceId: 'payments-api', fingerprint, status, category: 'UNKNOWN',
      severity: 'UNATTRIBUTED', severityReason: 'integration test', decisionStatus: 'PENDING',
      summary: 'integration test incident', detectedAt: new Date().toISOString(),
      recurrenceOf: null,
    });
    await inRolledBackTransaction(async (tx) => {
      const first = await tx.incidents.save(make('DETECTED'));
      expect((await tx.incidents.findOpenByFingerprint(runId, fingerprint)).id).toBe(first.id);
      await expect(tx.incidents.save(make('DETECTED'))).rejects.toBeInstanceOf(ConflictError);
    });
  });

  it('poll executions record lifecycle and orphans are closed', async () => {
    const started = await repos.pollState.startExecution({
      runId, serviceId: 'payments-api', workerId: 'it-worker', startedAt: new Date().toISOString(),
      windowStart: null, windowEnd: null, status: 'RUNNING', metricSeries: 0, logEntries: 0,
      observationsStored: 0, observationsDuplicate: 0, observationsInsufficient: 0,
      detection: {}, warnings: [], error: null,
    });
    const closed = await repos.pollState.failOrphanedExecutions(runId, 'payments-api', 'test orphan');
    expect(closed).toBeGreaterThanOrEqual(1);
    const [latest] = await repos.pollState.listExecutions({ runId, limit: 1 });
    expect(latest.id).toBe(started.id);
    expect(latest.status).toBe('FAILED');
  });
});
