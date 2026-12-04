import { query } from '../sql.js';
import { mapApproval } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/approval-repository.js').ApprovalRepository}
 */
export function createPgApprovalRepository(executor) {
  return {
    async append(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.approvals (
             id, action_id, action_digest, decision, reviewer_id, rationale, expires_at
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7
           )
           returning *`,
          [
            record.id ?? null,
            record.actionId,
            record.actionDigest,
            record.decision,
            record.reviewerId,
            record.rationale,
            record.expiresAt,
          ],
        );
        return mapApproval(result.rows[0]);
      });
    },

    async listByAction(actionId) {
      const result = await query(
        executor,
        `select * from ops.approvals where action_id = $1 order by decided_at desc`,
        [actionId],
      );
      return result.rows.map(mapApproval);
    },
  };
}
