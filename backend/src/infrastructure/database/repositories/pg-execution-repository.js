import { query } from '../sql.js';
import { mapExecution } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/execution-repository.js').ExecutionRepository}
 */
export function createPgExecutionRepository(executor) {
  return {
    async findById(id) {
      const result = await query(
        executor,
        `select * from ops.action_executions where id = $1`,
        [id],
      );
      return result.rows[0] ? mapExecution(result.rows[0]) : null;
    },

    async findByIdempotencyKey(incidentId, idempotencyKey) {
      const result = await query(
        executor,
        `select * from ops.action_executions
         where incident_id = $1 and idempotency_key = $2`,
        [incidentId, idempotencyKey],
      );
      return result.rows[0] ? mapExecution(result.rows[0]) : null;
    },

    async findByActionId(actionId) {
      const result = await query(
        executor,
        `select * from ops.action_executions
         where action_id = $1 and status <> 'REFUSED'
         order by created_at desc
         limit 1`,
        [actionId],
      );
      return result.rows[0] ? mapExecution(result.rows[0]) : null;
    },

    async listByIncident(incidentId) {
      const result = await query(
        executor,
        `select * from ops.action_executions where incident_id = $1 order by created_at`,
        [incidentId],
      );
      return result.rows.map(mapExecution);
    },

    async appendReplay(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.action_replays (
             id, execution_id, submitted_key, actor_label, outcome
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5
           )
           returning *`,
          [
            record.id ?? null,
            record.executionId,
            record.submittedKey,
            record.actorLabel,
            record.outcome,
          ],
        );
        const row = result.rows[0];
        return {
          id: String(row.id),
          executionId: String(row.execution_id),
          submittedKey: String(row.submitted_key),
          actorLabel: String(row.actor_label),
          receivedAt: new Date(
            /** @type {string|Date} */ (row.received_at),
          ).toISOString(),
          outcome: /** @type {'SUPPRESSED'|'KEY_CONFLICT'} */ (row.outcome),
        };
      });
    },

    async listReplaysByExecution(executionId) {
      const result = await query(
        executor,
        `select * from ops.action_replays where execution_id = $1 order by received_at`,
        [executionId],
      );
      return result.rows.map((row) => ({
        id: String(row.id),
        executionId: String(row.execution_id),
        submittedKey: String(row.submitted_key),
        actorLabel: String(row.actor_label),
        receivedAt: new Date(
          /** @type {string|Date} */ (row.received_at),
        ).toISOString(),
        outcome: /** @type {'SUPPRESSED'|'KEY_CONFLICT'} */ (row.outcome),
      }));
    },

    async save(execution) {
      return withPgErrorMapping(async () => {
        const existing = execution.id
          ? await this.findById(execution.id)
          : null;
        if (!existing) {
          const result = await query(
            executor,
            `insert into ops.action_executions (
               id, incident_id, action_id, idempotency_key, action_digest, status,
               actor_id, actor_label, safety_check_id, approval_id,
               before_state, after_state, outcome, started_at, completed_at
             ) values (
               coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6::ops.execution_status,
               $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb, $14, $15
             )
             returning *`,
            [
              execution.id ?? null,
              execution.incidentId,
              execution.actionId,
              execution.idempotencyKey,
              execution.actionDigest,
              execution.status,
              execution.actorId,
              execution.actorLabel,
              execution.safetyCheckId,
              execution.approvalId,
              execution.beforeState == null ? null : JSON.stringify(execution.beforeState),
              execution.afterState == null ? null : JSON.stringify(execution.afterState),
              execution.outcome == null ? null : JSON.stringify(execution.outcome),
              execution.startedAt,
              execution.completedAt,
            ],
          );
          return mapExecution(result.rows[0]);
        }

        const result = await query(
          executor,
          `update ops.action_executions set
             status = $2::ops.execution_status,
             before_state = $3::jsonb,
             after_state = $4::jsonb,
             outcome = $5::jsonb,
             started_at = $6,
             completed_at = $7,
             approval_id = $8
           where id = $1
           returning *`,
          [
            execution.id,
            execution.status,
            execution.beforeState == null ? null : JSON.stringify(execution.beforeState),
            execution.afterState == null ? null : JSON.stringify(execution.afterState),
            execution.outcome == null ? null : JSON.stringify(execution.outcome),
            execution.startedAt,
            execution.completedAt,
            execution.approvalId,
          ],
        );
        return mapExecution(result.rows[0]);
      });
    },
  };
}
