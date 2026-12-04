import { query } from '../sql.js';
import { mapService } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/service-repository.js').ServiceRepository}
 */
export function createPgServiceRepository(executor) {
  return {
    async findById(id) {
      const result = await query(
        executor,
        `select id, name, team_id, on_edge_path, description, active
         from ops.services where id = $1`,
        [id],
      );
      return result.rows[0] ? mapService(result.rows[0]) : null;
    },

    async list(filter = {}) {
      const activeOnly = filter.activeOnly !== false;
      const result = await query(
        executor,
        activeOnly
          ? `select id, name, team_id, on_edge_path, description, active
             from ops.services where active = true order by id`
          : `select id, name, team_id, on_edge_path, description, active
             from ops.services order by id`,
      );
      return result.rows.map(mapService);
    },

    async save(service) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.services (id, name, team_id, on_edge_path, description, active)
           values ($1,$2,$3,$4,$5,$6)
           on conflict (id) do update set
             name = excluded.name,
             team_id = excluded.team_id,
             on_edge_path = excluded.on_edge_path,
             description = excluded.description,
             active = excluded.active
           returning id, name, team_id, on_edge_path, description, active`,
          [
            service.id,
            service.name,
            service.teamId,
            service.onEdgePath,
            service.description,
            service.active,
          ],
        );
        return mapService(result.rows[0]);
      });
    },

    async listDependencies() {
      const result = await query(
        executor,
        `select caller_id, callee_id, on_edge_path from ops.service_dependencies`,
      );
      return result.rows.map((row) => ({
        callerId: String(row.caller_id),
        calleeId: String(row.callee_id),
        onEdgePath: Boolean(row.on_edge_path),
      }));
    },
  };
}
