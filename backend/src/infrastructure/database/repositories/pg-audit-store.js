import { query } from '../sql.js';
import { mapAudit } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/audit-store.js').AuditStore}
 */
export function createPgAuditStore(executor) {
  return {
    async append(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.audit_events (
             incident_id, event_type, actor_id, actor_label, entity_type, entity_id,
             note, before_state, after_state
           ) values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb)
           returning *`,
          [
            record.incidentId,
            record.eventType,
            record.actorId,
            record.actorLabel,
            record.entityType,
            record.entityId,
            record.note,
            record.beforeState == null ? null : JSON.stringify(record.beforeState),
            record.afterState == null ? null : JSON.stringify(record.afterState),
          ],
        );
        return mapAudit(result.rows[0]);
      });
    },

    async listByIncident(incidentId) {
      const result = await query(
        executor,
        `select * from ops.audit_events where incident_id = $1 order by id`,
        [incidentId],
      );
      return result.rows.map(mapAudit);
    },

    async listByAggregate(aggregateId) {
      return this.listByIncident(aggregateId);
    },
  };
}
