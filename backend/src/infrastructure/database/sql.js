/**
 * @typedef {import('pg').Pool | import('pg').PoolClient} PgExecutor
 */

/**
 * @param {PgExecutor} executor
 * @param {string} text
 * @param {unknown[]} [params]
 */
export async function query(executor, text, params = []) {
  return executor.query(text, params);
}
