import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {Record<string, unknown>} row
 */
function mapClosure(row) {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    verificationId: String(row.verification_id),
    closedBy: String(row.closed_by),
    rationale: String(row.rationale),
    budgetConsumedFailures: Number(row.budget_consumed_failures),
    budgetConsumedPercent:
      row.budget_consumed_percent == null
        ? null
        : Number(row.budget_consumed_percent),
    budgetBasis: /** @type {any} */ (row.budget_basis),
    closedAt: new Date(/** @type {string|Date} */ (row.closed_at)).toISOString(),
  };
}

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/closure-repository.js').ClosureRepository}
 */
export function createPgClosureRepository(executor) {
  return {
    async append(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.incident_closures (
             id, incident_id, verification_id, closed_by, rationale,
             budget_consumed_failures, budget_consumed_percent, budget_basis, closed_at
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5,
             $6, $7, $8, coalesce($9::timestamptz, clock_timestamp())
           )
           returning *`,
          [
            record.id ?? null,
            record.incidentId,
            record.verificationId,
            record.closedBy,
            record.rationale,
            record.budgetConsumedFailures,
            record.budgetConsumedPercent,
            record.budgetBasis,
            record.closedAt ?? null,
          ],
        );
        return mapClosure(result.rows[0]);
      });
    },

    async listByIncident(incidentId) {
      const result = await query(
        executor,
        `select * from ops.incident_closures where incident_id = $1 order by closed_at`,
        [incidentId],
      );
      return result.rows.map(mapClosure);
    },

    async findByVerification(verificationId) {
      const result = await query(
        executor,
        `select * from ops.incident_closures where verification_id = $1`,
        [verificationId],
      );
      return result.rows[0] ? mapClosure(result.rows[0]) : null;
    },
  };
}
