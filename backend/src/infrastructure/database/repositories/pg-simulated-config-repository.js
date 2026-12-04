import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';
import { ConflictError } from '../../../domain/errors/http-domain-error.js';

/**
 * @param {Record<string, unknown>} row
 */
function mapRow(row) {
  return {
    runId: String(row.run_id),
    objectId: String(row.object_id),
    fieldPath: String(row.field_path),
    value: row.value,
    version: Number(row.version),
    updatedAt: new Date(/** @type {string|Date} */ (row.updated_at)).toISOString(),
  };
}

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/simulated-config-repository.js').SimulatedConfigRepository}
 */
export function createPgSimulatedConfigRepository(executor) {
  return {
    async find(runId, objectId, fieldPath) {
      const result = await query(
        executor,
        `select * from ops.simulated_config_state
         where run_id = $1 and object_id = $2 and field_path = $3
         for update`,
        [runId, objectId, fieldPath],
      );
      return result.rows[0] ? mapRow(result.rows[0]) : null;
    },

    async listByRun(runId, objectId) {
      /** @type {unknown[]} */
      const params = [runId];
      let sql = `select * from ops.simulated_config_state where run_id = $1`;
      if (objectId) {
        params.push(objectId);
        sql += ` and object_id = $2`;
      }
      const result = await query(executor, sql, params);
      return result.rows.map(mapRow);
    },

    async upsert(row) {
      return withPgErrorMapping(async () => {
        if (row.expectedVersion != null) {
          const current = await this.find(row.runId, row.objectId, row.fieldPath);
          if (!current && row.expectedVersion !== 0) {
            throw new ConflictError(
              `Stale configuration version: expected ${row.expectedVersion}, found none`,
            );
          }
          if (current && current.version !== row.expectedVersion) {
            throw new ConflictError(
              `Stale configuration version: expected ${row.expectedVersion}, found ${current.version}`,
            );
          }
        }

        const result = await query(
          executor,
          `insert into ops.simulated_config_state (
             run_id, object_id, field_path, value, version, updated_at
           ) values ($1, $2, $3, $4::jsonb, 1, coalesce($5::timestamptz, now()))
           on conflict (run_id, object_id, field_path) do update set
             value = excluded.value,
             version = ops.simulated_config_state.version + 1,
             updated_at = excluded.updated_at
           returning *`,
          [
            row.runId,
            row.objectId,
            row.fieldPath,
            JSON.stringify(row.value),
            row.updatedAt ?? null,
          ],
        );
        return mapRow(result.rows[0]);
      });
    },
  };
}
