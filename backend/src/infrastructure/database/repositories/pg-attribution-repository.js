import { query } from '../sql.js';
import { mapAttribution } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/attribution-repository.js').AttributionRepository}
 */
export function createPgAttributionRepository(executor) {
  return {
    async findById(id) {
      const result = await query(
        executor,
        `select * from ops.attributions where id = $1`,
        [id],
      );
      return result.rows[0] ? mapAttribution(result.rows[0]) : null;
    },

    async listByIncident(incidentId) {
      const result = await query(
        executor,
        `select * from ops.attributions where incident_id = $1 order by created_at`,
        [incidentId],
      );
      return result.rows.map(mapAttribution);
    },

    async save(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.attributions (
             id, run_id, incident_id, analysis_id, revision_id, cause_type, status,
             causal_service_id, causal_component, explanation, ruled_out, missing_evidence,
             reviewer_id, reviewed_at, review_note
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7,
             $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14, $15
           )
           on conflict (id) do update set
             status = excluded.status,
             reviewer_id = excluded.reviewer_id,
             reviewed_at = excluded.reviewed_at,
             review_note = excluded.review_note,
             explanation = excluded.explanation,
             ruled_out = excluded.ruled_out,
             missing_evidence = excluded.missing_evidence,
             causal_service_id = excluded.causal_service_id,
             causal_component = excluded.causal_component,
             cause_type = excluded.cause_type,
             revision_id = excluded.revision_id,
             analysis_id = excluded.analysis_id
           returning *`,
          [
            record.id ?? null,
            record.runId,
            record.incidentId,
            record.analysisId,
            record.revisionId,
            record.causeType,
            record.status,
            record.causalServiceId,
            record.causalComponent,
            record.explanation,
            JSON.stringify(record.ruledOut ?? []),
            JSON.stringify(record.missingEvidence ?? []),
            record.reviewerId,
            record.reviewedAt,
            record.reviewNote,
          ],
        );
        return mapAttribution(result.rows[0]);
      });
    },
  };
}
