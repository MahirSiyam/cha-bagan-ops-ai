import pg from 'pg';

/**
 * Create a pg Pool when DATABASE_URL is configured; otherwise null.
 * @param {{ connectionString?: string, ssl?: boolean }} options
 * @returns {import('pg').Pool | null}
 */
export function createPgPool(options) {
  if (!options.connectionString) {
    return null;
  }

  return new pg.Pool({
    connectionString: options.connectionString,
    ssl: options.ssl ? { rejectUnauthorized: false } : undefined,
  });
}

/**
 * @param {import('pg').Pool | null} pool
 * @returns {Promise<{ ok: boolean, detail: string }>}
 */
export async function checkDatabase(pool) {
  if (!pool) {
    return { ok: false, detail: 'database pool not configured' };
  }

  try {
    const client = await pool.connect();
    try {
      await client.query('select 1');
      const schema = await client.query(
        `select 1 from information_schema.schemata where schema_name = 'ops'`,
      );
      if (schema.rowCount === 0) {
        return { ok: false, detail: 'ops schema missing — apply 001_initial_schema.sql' };
      }
      return { ok: true, detail: 'reachable; ops schema present' };
    } finally {
      client.release();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error';
    return { ok: false, detail: message };
  }
}
