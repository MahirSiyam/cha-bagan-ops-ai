import { query } from '../sql.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/config-object-repository.js').ConfigObjectRepository}
 */
export function createPgConfigObjectRepository(executor) {
  return {
    async listByService(serviceId) {
      const result = await query(
        executor,
        `select id, kind, name, service_id
           from ops.config_objects
          where service_id = $1
          order by kind, name`,
        [serviceId],
      );
      return result.rows.map((row) => ({
        id: String(row.id),
        kind: String(row.kind),
        name: String(row.name),
        serviceId: row.service_id == null ? null : String(row.service_id),
      }));
    },
  };
}
