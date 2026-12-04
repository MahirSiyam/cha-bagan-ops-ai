import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';

/** @param {Record<string, any>} row */
function mapDetection(row) {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    incidentId: String(row.incident_id),
    bucketKey: String(row.bucket_key),
    detectedAt: new Date(row.detected_at).toISOString(),
    signals: row.signals ?? [],
    sliEvaluationId: row.sli_evaluation_id == null ? null : String(row.sli_evaluation_id),
    evidenceIds: (row.evidence_ids ?? []).map(String),
    sourceRefs: row.source_refs ?? {},
  };
}

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/incident-detection-repository.js').IncidentDetectionRepository}
 */
export function createPgIncidentDetectionRepository(executor) {
  return {
    async record(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.incident_detections
             (run_id, incident_id, bucket_key, detected_at, signals, sli_evaluation_id, evidence_ids, source_refs)
           values ($1, $2, $3, $4, $5::jsonb, $6, $7::uuid[], $8::jsonb)
           on conflict (incident_id, bucket_key) do update set
             detected_at = greatest(ops.incident_detections.detected_at, excluded.detected_at),
             signals = excluded.signals,
             sli_evaluation_id = coalesce(excluded.sli_evaluation_id, ops.incident_detections.sli_evaluation_id),
             evidence_ids = excluded.evidence_ids,
             source_refs = excluded.source_refs
           returning *`,
          [
            record.runId,
            record.incidentId,
            record.bucketKey,
            record.detectedAt,
            JSON.stringify(record.signals ?? []),
            record.sliEvaluationId,
            record.evidenceIds ?? [],
            JSON.stringify(record.sourceRefs ?? {}),
          ],
        );
        return mapDetection(result.rows[0]);
      });
    },

    async listByIncident(incidentId, options = {}) {
      const result = await query(
        executor,
        `select * from ops.incident_detections
          where incident_id = $1 order by detected_at desc limit $2`,
        [incidentId, Math.min(Math.max(options.limit ?? 50, 1), 500)],
      );
      return result.rows.map(mapDetection);
    },
  };
}
