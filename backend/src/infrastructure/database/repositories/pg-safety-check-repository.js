import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {Record<string, unknown>} row
 */
function mapSafetyCheck(row) {
  return {
    id: String(row.id),
    actionId: String(row.action_id),
    policyId: String(row.policy_id),
    decision: /** @type {'ALLOW'|'REQUIRE_APPROVAL'|'REFUSE'} */ (row.decision),
    guards: row.guards ?? [],
    reason: String(row.reason),
    checkedAt: new Date(/** @type {string|Date} */ (row.checked_at)).toISOString(),
  };
}

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/safety-check-repository.js').SafetyCheckRepository}
 */
export function createPgSafetyCheckRepository(executor) {
  return {
    async append(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.safety_checks (
             id, action_id, policy_id, decision, guards, reason
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4::ops.safety_decision,
             $5::jsonb, $6
           )
           returning *`,
          [
            record.id ?? null,
            record.actionId,
            record.policyId,
            record.decision,
            JSON.stringify(record.guards ?? []),
            record.reason,
          ],
        );
        return mapSafetyCheck(result.rows[0]);
      });
    },

    async listByAction(actionId) {
      const result = await query(
        executor,
        `select * from ops.safety_checks where action_id = $1 order by checked_at`,
        [actionId],
      );
      return result.rows.map(mapSafetyCheck);
    },

    async findById(id) {
      const result = await query(
        executor,
        `select * from ops.safety_checks where id = $1`,
        [id],
      );
      return result.rows[0] ? mapSafetyCheck(result.rows[0]) : null;
    },
  };
}
