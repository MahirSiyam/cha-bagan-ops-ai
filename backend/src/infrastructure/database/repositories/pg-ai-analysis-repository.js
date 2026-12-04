import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {Record<string, unknown>} row
 */
function mapAiAnalysis(row) {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    model: String(row.model),
    inputDigest: String(row.input_digest),
    inputEvidenceIds: Array.isArray(row.input_evidence_ids)
      ? row.input_evidence_ids.map(String)
      : [],
    status: /** @type {any} */ (row.status),
    rawOutput: row.raw_output == null ? null : String(row.raw_output),
    validatedOutput: row.validated_output ?? null,
    validationErrors: row.validation_errors ?? null,
    errorMessage: row.error_message == null ? null : String(row.error_message),
    startedAt: new Date(/** @type {string|Date} */ (row.started_at)).toISOString(),
    completedAt: row.completed_at
      ? new Date(/** @type {string|Date} */ (row.completed_at)).toISOString()
      : null,
    durationMs: row.duration_ms == null ? null : Number(row.duration_ms),
    inputTokens: row.input_tokens == null ? null : Number(row.input_tokens),
    outputTokens: row.output_tokens == null ? null : Number(row.output_tokens),
  };
}

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/ai-analysis-repository.js').AiAnalysisRepository}
 */
export function createPgAiAnalysisRepository(executor) {
  return {
    async findById(id) {
      const result = await query(
        executor,
        `select * from ops.ai_analysis_runs where id = $1`,
        [id],
      );
      return result.rows[0] ? mapAiAnalysis(result.rows[0]) : null;
    },

    async listByIncident(incidentId) {
      const result = await query(
        executor,
        `select * from ops.ai_analysis_runs where incident_id = $1 order by started_at`,
        [incidentId],
      );
      return result.rows.map(mapAiAnalysis);
    },

    async save(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.ai_analysis_runs (
             id, incident_id, model, input_digest, input_evidence_ids, status,
             raw_output, validated_output, validation_errors, error_message,
             started_at, completed_at, duration_ms, input_tokens, output_tokens
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5::uuid[], $6,
             $7, $8::jsonb, $9::jsonb, $10, $11, $12, $13, $14, $15
           )
           on conflict (id) do update set
             model = excluded.model,
             input_digest = excluded.input_digest,
             input_evidence_ids = excluded.input_evidence_ids,
             status = excluded.status,
             raw_output = excluded.raw_output,
             validated_output = excluded.validated_output,
             validation_errors = excluded.validation_errors,
             error_message = excluded.error_message,
             completed_at = excluded.completed_at,
             duration_ms = excluded.duration_ms,
             input_tokens = excluded.input_tokens,
             output_tokens = excluded.output_tokens
           returning *`,
          [
            record.id ?? null,
            record.incidentId,
            record.model,
            record.inputDigest,
            record.inputEvidenceIds ?? [],
            record.status,
            record.rawOutput,
            record.validatedOutput == null
              ? null
              : JSON.stringify(record.validatedOutput),
            record.validationErrors == null
              ? null
              : JSON.stringify(record.validationErrors),
            record.errorMessage,
            record.startedAt,
            record.completedAt,
            record.durationMs,
            record.inputTokens,
            record.outputTokens,
          ],
        );
        return mapAiAnalysis(result.rows[0]);
      });
    },
  };
}
