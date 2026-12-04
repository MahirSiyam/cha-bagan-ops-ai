import { createRepositories } from './create-repositories.js';

/**
 * @param {import('pg').Pool} pool
 * @returns {import('../../application/ports/out/unit-of-work.js').UnitOfWork}
 */
export function createPgUnitOfWork(pool) {
  return {
    async run(work) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const ctx = createRepositories(client);
        const result = await work(ctx);
        await client.query('commit');
        return result;
      } catch (error) {
        try {
          await client.query('rollback');
        } catch {
          // ignore rollback failure; original error is primary
        }
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
