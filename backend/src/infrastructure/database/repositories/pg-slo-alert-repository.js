import { query } from '../sql.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/slo-alert-repository.js').SloAlertRepository}
 */
export function createPgSloAlertRepository(executor) {
  return {
    async upsertFiring(input) {
      const existing = await query(
        executor,
        `select * from ops.slo_alerts
         where coalesce(slo_config_id::text, '') = coalesce($1::text, '')
           and alert_type = $2 and scope_key = $3 and status = 'FIRING'
         limit 1`,
        [input.sloConfigId ?? null, input.alertType, input.scopeKey],
      );
      if (existing.rows[0]) {
        const updated = await query(
          executor,
          `update ops.slo_alerts
           set reason = $2, last_evaluated_at = now(),
               previous_valid_evaluation_id = coalesce($3::uuid, previous_valid_evaluation_id)
           where id = $1
           returning *`,
          [existing.rows[0].id, input.reason, input.previousValidEvaluationId ?? null],
        );
        return mapAlert(updated.rows[0]);
      }
      const inserted = await query(
        executor,
        `insert into ops.slo_alerts (
           run_id, slo_config_id, alert_type, scope_key, status,
           service_id, merchant_id, reason, previous_valid_evaluation_id
         ) values ($1,$2,$3,$4,'FIRING',$5,$6,$7,$8)
         returning *`,
        [
          input.runId ?? null,
          input.sloConfigId ?? null,
          input.alertType,
          input.scopeKey,
          input.serviceId ?? null,
          input.merchantId ?? null,
          input.reason,
          input.previousValidEvaluationId ?? null,
        ],
      );
      const alert = mapAlert(inserted.rows[0]);
      await query(
        executor,
        `insert into ops.slo_alert_events (alert_id, event_type, reason, payload)
         values ($1,'FIRED',$2,'{}'::jsonb)`,
        [alert.id, input.reason],
      );
      return alert;
    },

    async clear(input) {
      const existing = await query(
        executor,
        `select * from ops.slo_alerts
         where coalesce(slo_config_id::text, '') = coalesce($1::text, '')
           and alert_type = $2 and scope_key = $3 and status = 'FIRING'
         limit 1`,
        [input.sloConfigId ?? null, input.alertType, input.scopeKey],
      );
      if (!existing.rows[0]) return null;
      const updated = await query(
        executor,
        `update ops.slo_alerts
         set status = 'CLEARED', cleared_at = now(), reason = $2, last_evaluated_at = now()
         where id = $1
         returning *`,
        [existing.rows[0].id, input.reason],
      );
      const alert = mapAlert(updated.rows[0]);
      await query(
        executor,
        `insert into ops.slo_alert_events (alert_id, event_type, reason, payload)
         values ($1,'CLEARED',$2,'{}'::jsonb)`,
        [alert.id, input.reason],
      );
      return alert;
    },

    async list(filter = {}) {
      /** @type {unknown[]} */
      const params = [];
      const clauses = [];
      if (filter.status) {
        params.push(filter.status);
        clauses.push(`status = $${params.length}`);
      }
      if (filter.serviceId) {
        params.push(filter.serviceId);
        clauses.push(`service_id = $${params.length}`);
      }
      if (filter.merchantId) {
        params.push(filter.merchantId);
        clauses.push(`merchant_id = $${params.length}`);
      }
      if (filter.alertType) {
        params.push(filter.alertType);
        clauses.push(`alert_type = $${params.length}`);
      }
      const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
      params.push(filter.limit ?? 100);
      const result = await query(
        executor,
        `select * from ops.slo_alerts ${where}
         order by last_evaluated_at desc
         limit $${params.length}`,
        params,
      );
      return result.rows.map(mapAlert);
    },
  };
}

/** @param {any} row */
function mapAlert(row) {
  return {
    id: String(row.id),
    runId: row.run_id ? String(row.run_id) : null,
    sloConfigId: row.slo_config_id ? String(row.slo_config_id) : null,
    alertType: row.alert_type,
    scopeKey: String(row.scope_key),
    status: row.status,
    serviceId: row.service_id ?? null,
    merchantId: row.merchant_id ?? null,
    reason: String(row.reason),
    firstFiredAt: new Date(row.first_fired_at).toISOString(),
    lastEvaluatedAt: new Date(row.last_evaluated_at).toISOString(),
    clearedAt: row.cleared_at ? new Date(row.cleared_at).toISOString() : null,
    previousValidEvaluationId: row.previous_valid_evaluation_id
      ? String(row.previous_valid_evaluation_id)
      : null,
  };
}
