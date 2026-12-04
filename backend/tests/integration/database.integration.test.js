import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createContainer } from '../../src/bootstrap/container.js';
import { createApp } from '../../src/app.js';
import { createPgPool, checkDatabase } from '../../src/infrastructure/database/pg-pool.js';
import { createRepositories } from '../../src/infrastructure/database/create-repositories.js';
import { createPgUnitOfWork } from '../../src/infrastructure/database/pg-unit-of-work.js';
import { query } from '../../src/infrastructure/database/sql.js';

const databaseUrl = process.env.DATABASE_URL;
const hasDatabase = Boolean(databaseUrl && databaseUrl.length > 0);

describe.skipIf(!hasDatabase)('database integration (requires DATABASE_URL)', () => {
  const pool = createPgPool({
    connectionString: databaseUrl,
    ssl: process.env.DATABASE_SSL === 'true',
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  it('connects and finds ops schema', async () => {
    const health = await checkDatabase(pool);
    expect(health.ok).toBe(true);
  });

  it('reads seeded service directory via repository', async () => {
    const repos = createRepositories(/** @type {import('pg').Pool} */ (pool));
    const services = await repos.services.list({ activeOnly: true });
    expect(services.length).toBeGreaterThan(0);
    expect(services.some((s) => s.id === 'payments-api')).toBe(true);
  });

  it('reads active SLO configurations', async () => {
    const repos = createRepositories(/** @type {import('pg').Pool} */ (pool));
    const configs = await repos.sloConfigs.list({ activeOnly: true });
    expect(configs.length).toBeGreaterThan(0);
    expect(configs[0].burnTiers?.length).toBeGreaterThan(0);
  });

  it('rolls back a failed unit of work', async () => {
    const uow = createPgUnitOfWork(/** @type {import('pg').Pool} */ (pool));
    const marker = `rollback-test-${Date.now()}`;

    await expect(
      uow.run(async (ctx) => {
        await ctx.audit.append({
          incidentId: null,
          eventType: 'test.rollback',
          actorId: null,
          actorLabel: 'integration-test',
          entityType: 'test',
          entityId: marker,
          note: 'should roll back',
          beforeState: null,
          afterState: { marker },
        });
        throw new Error('force rollback');
      }),
    ).rejects.toThrow('force rollback');

    const result = await query(
      /** @type {import('pg').Pool} */ (pool),
      `select count(*)::int as count from ops.audit_events where entity_id = $1`,
      [marker],
    );
    expect(result.rows[0].count).toBe(0);
  });

  it('rejects duplicate observation keys (constraint)', async () => {
    const repos = createRepositories(/** @type {import('pg').Pool} */ (pool));
    const run = await query(
      /** @type {import('pg').Pool} */ (pool),
      `insert into ops.scenario_runs (source, status)
       values ('FIXTURE', 'RUNNING')
       returning id`,
    );
    const runId = run.rows[0].id;
    const observation = {
      runId,
      observationKey: `obs-${Date.now()}`,
      requestKey: null,
      observedAt: new Date().toISOString(),
      serviceId: 'payments-api',
      route: '/pay',
      outcome: 'SUCCESS',
      statusCode: 200,
      attemptNumber: 1,
      isCanary: false,
      meshRejected: false,
      onEdgePath: true,
      latencyMs: 12,
      traceId: null,
      raw: {},
    };

    await repos.telemetry.appendObservation(observation);
    await expect(repos.telemetry.appendObservation(observation)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('prevents mutation of immutable evidence records', async () => {
    const run = await query(
      /** @type {import('pg').Pool} */ (pool),
      `insert into ops.scenario_runs (source, status)
       values ('FIXTURE', 'RUNNING')
       returning id`,
    );
    const runId = run.rows[0].id;
    const repos = createRepositories(/** @type {import('pg').Pool} */ (pool));
    const evidence = await repos.evidence.append({
      runId,
      kind: 'METRIC',
      source: 'test',
      sourceKey: `k-${Date.now()}`,
      serviceId: 'payments-api',
      observedAt: new Date().toISOString(),
      windowStart: null,
      windowEnd: null,
      traceId: null,
      spanId: null,
      requestKey: null,
      queryLocator: {},
      payload: { name: 'errors', value: 1 },
      contentDigest: null,
    });

    await expect(
      query(
        /** @type {import('pg').Pool} */ (pool),
        `update ops.evidence_records set source = 'mutated' where id = $1`,
        [evidence.id],
      ),
    ).rejects.toThrow(/Append-only record/);
  });

  it('preserves browser-access restrictions for anon/authenticated', async () => {
    const roles = await query(
      /** @type {import('pg').Pool} */ (pool),
      `select rolname from pg_roles where rolname in ('anon', 'authenticated')`,
    );
    if (roles.rowCount === 0) {
      // Local non-Supabase Postgres may lack these roles; migration still revokes them when present.
      expect(true).toBe(true);
      return;
    }

    const privileges = await query(
      /** @type {import('pg').Pool} */ (pool),
      `select
         has_schema_privilege('anon', 'ops', 'usage') as anon_usage,
         has_table_privilege('anon', 'ops.services', 'select') as anon_select,
         has_schema_privilege('authenticated', 'ops', 'usage') as auth_usage,
         has_table_privilege('authenticated', 'ops.services', 'select') as auth_select`,
    );
    const row = privileges.rows[0];
    expect(row.anon_usage).toBe(false);
    expect(row.anon_select).toBe(false);
    expect(row.auth_usage).toBe(false);
    expect(row.auth_select).toBe(false);
  });
});

describe.skipIf(!hasDatabase)('authenticated directory HTTP (requires DB + auth fixtures)', () => {
  it('returns 401 without bearer token', async () => {
    const container = createContainer({
      ...process.env,
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      READINESS_REQUIRE_DATABASE: 'false',
      CORS_ORIGINS: 'http://localhost:5173',
    });
    const app = createApp(container);
    const response = await request(app).get('/api/directory/services');
    expect(response.status).toBe(401);
    await container.dispose();
  });
});

describe.skipIf(hasDatabase)('database integration skipped', () => {
  it('documents that DATABASE_URL was not available', () => {
    expect(hasDatabase).toBe(false);
  });
});
