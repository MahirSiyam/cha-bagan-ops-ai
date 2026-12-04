/**
 * Apply a supabase/migrations/*.sql file via pg (backend only).
 *
 * Default is 001_initial_schema.sql (unchanged behaviour). Additive migrations are
 * idempotent and are applied by name:
 *   npm run db:migrate -- 002_autonomous_telemetry.sql
 *
 * Usage:
 *   DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-....pooler.supabase.com:5432/postgres \
 *   node scripts/apply-migration.js
 *
 * Prefer the Supabase "postgres" (or session pooler) role for DDL. App runtime
 * should later use the restricted ops_api login.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../src/load-env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationName = process.argv[2] ?? '001_initial_schema.sql';
if (!/^[0-9]{3}_[a-z0-9_]+\.sql$/.test(migrationName)) {
  console.error(`Invalid migration file name: ${migrationName}`);
  process.exit(1);
}
const migrationPath = path.resolve(
  __dirname,
  '../../supabase/migrations',
  migrationName,
);

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error(
    'DATABASE_URL is required. Set it in backend/.env to the Supabase Postgres URI (postgres role for migrations).',
  );
  process.exit(1);
}

const sql = fs.readFileSync(migrationPath, 'utf8');
const client = new pg.Client({
  connectionString: databaseUrl,
  ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
});

await client.connect();
try {
  console.log('Applying', migrationPath);
  await client.query(sql);
  const tables = await client.query(
    `select table_name
       from information_schema.tables
      where table_schema = 'ops'
      order by table_name`,
  );
  console.log(`ops schema ready: ${tables.rowCount} tables`);
  for (const row of tables.rows) {
    console.log(` - ops.${row.table_name}`);
  }
} finally {
  await client.end();
}
