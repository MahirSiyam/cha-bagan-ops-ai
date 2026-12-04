import { query } from '../sql.js';
import { mapVerification } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/verification-repository.js').VerificationRepository}
 */
export function createPgVerificationRepository(executor) {
  return {
    async append(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.verifications (
             id, run_id, incident_id, execution_id, evaluation_id, cause_removed,
             symptom_resolved, result, reason, evidence
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6,
             $7, $8, $9, $10::jsonb
           )
           returning *`,
          [
            record.id ?? null,
            record.runId,
            record.incidentId,
            record.executionId,
            record.evaluationId,
            record.causeRemoved,
            record.symptomResolved,
            record.result,
            record.reason,
            JSON.stringify(record.evidence ?? []),
          ],
        );
        return mapVerification(result.rows[0]);
      });
    },

    async listByIncident(incidentId) {
      const result = await query(
        executor,
        `select * from ops.verifications where incident_id = $1 order by verified_at`,
        [incidentId],
      );
      return result.rows.map(mapVerification);
    },
  };
}
