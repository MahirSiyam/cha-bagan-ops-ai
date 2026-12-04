import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {Record<string, unknown>} row
 */
function mapBlastRadius(row) {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    internalErrorRate:
      row.internal_error_rate == null ? null : Number(row.internal_error_rate),
    userErrorRate: row.user_error_rate == null ? null : Number(row.user_error_rate),
    userFailedRequests:
      row.user_failed_requests == null ? null : Number(row.user_failed_requests),
    totalAttempts: row.total_attempts == null ? null : Number(row.total_attempts),
    retryAttempts: row.retry_attempts == null ? null : Number(row.retry_attempts),
    failedAttempts: row.failed_attempts == null ? null : Number(row.failed_attempts),
    attemptsPerFailedRequest:
      row.attempts_per_failed_request == null
        ? null
        : Number(row.attempts_per_failed_request),
    loadAmplification:
      row.load_amplification == null ? null : Number(row.load_amplification),
    affectedServices: row.affected_services ?? [],
    affectedRoutes: row.affected_routes ?? [],
    affectedPods: row.affected_pods ?? [],
    affectedJourneys: row.affected_journeys ?? [],
    counterEvidence: row.counter_evidence ?? [],
    reason: String(row.reason),
    createdAt: new Date(/** @type {string|Date} */ (row.created_at)).toISOString(),
    // Extended fields stored inside counter_evidence envelope when present (schema has no dedicated columns).
    calculationBasis: row.calculation_basis ?? null,
    inputEvidenceIds: row.input_evidence_ids ?? null,
    severitySnapshot: row.severity_snapshot ?? null,
  };
}

/**
 * Persist assessment. Extra basis/evidence/severity are embedded in counter_evidence
 * under `__meta` so we do not invent schema migrations mid-hackathon; reason stays human-readable.
 *
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/blast-radius-repository.js').BlastRadiusRepository}
 */
export function createPgBlastRadiusRepository(executor) {
  return {
    async findById(id) {
      const result = await query(
        executor,
        `select * from ops.blast_radius_assessments where id = $1`,
        [id],
      );
      return result.rows[0] ? hydrate(mapBlastRadius(result.rows[0])) : null;
    },

    async listByIncident(incidentId) {
      const result = await query(
        executor,
        `select * from ops.blast_radius_assessments where incident_id = $1 order by created_at`,
        [incidentId],
      );
      return result.rows.map((row) => hydrate(mapBlastRadius(row)));
    },

    async save(record) {
      return withPgErrorMapping(async () => {
        const counterEvidence = packCounterEvidence(record);
        const result = await query(
          executor,
          `insert into ops.blast_radius_assessments (
             id, incident_id, internal_error_rate, user_error_rate, user_failed_requests,
             total_attempts, retry_attempts, failed_attempts, attempts_per_failed_request,
             load_amplification, affected_services, affected_routes, affected_pods,
             affected_journeys, counter_evidence, reason
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5,
             $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb,
             $14::jsonb, $15::jsonb, $16
           )
           on conflict (id) do update set
             internal_error_rate = excluded.internal_error_rate,
             user_error_rate = excluded.user_error_rate,
             user_failed_requests = excluded.user_failed_requests,
             total_attempts = excluded.total_attempts,
             retry_attempts = excluded.retry_attempts,
             failed_attempts = excluded.failed_attempts,
             attempts_per_failed_request = excluded.attempts_per_failed_request,
             load_amplification = excluded.load_amplification,
             affected_services = excluded.affected_services,
             affected_routes = excluded.affected_routes,
             affected_pods = excluded.affected_pods,
             affected_journeys = excluded.affected_journeys,
             counter_evidence = excluded.counter_evidence,
             reason = excluded.reason
           returning *`,
          [
            record.id ?? null,
            record.incidentId,
            record.internalErrorRate,
            record.userErrorRate,
            record.userFailedRequests,
            record.totalAttempts,
            record.retryAttempts,
            record.failedAttempts,
            record.attemptsPerFailedRequest,
            record.loadAmplification,
            JSON.stringify(record.affectedServices ?? []),
            JSON.stringify(record.affectedRoutes ?? []),
            JSON.stringify(record.affectedPods ?? []),
            JSON.stringify(record.affectedJourneys ?? []),
            JSON.stringify(counterEvidence),
            record.reason,
          ],
        );
        return hydrate(mapBlastRadius(result.rows[0]));
      });
    },
  };
}

/**
 * @param {import('../../../application/ports/out/blast-radius-repository.js').BlastRadiusAssessmentRecord} record
 */
function packCounterEvidence(record) {
  const base = Array.isArray(record.counterEvidence)
    ? [...record.counterEvidence]
    : [];
  base.push({
    __meta: true,
    calculationBasis: record.calculationBasis ?? null,
    inputEvidenceIds: record.inputEvidenceIds ?? null,
    severitySnapshot: record.severitySnapshot ?? null,
  });
  return base;
}

/**
 * @param {import('../../../application/ports/out/blast-radius-repository.js').BlastRadiusAssessmentRecord} record
 */
function hydrate(record) {
  const list = Array.isArray(record.counterEvidence)
    ? record.counterEvidence
    : [];
  const meta = list.find(
    (item) => item && typeof item === 'object' && item.__meta === true,
  );
  const counterEvidence = list.filter(
    (item) => !(item && typeof item === 'object' && item.__meta === true),
  );
  return {
    ...record,
    counterEvidence,
    calculationBasis: meta?.calculationBasis ?? record.calculationBasis ?? null,
    inputEvidenceIds: meta?.inputEvidenceIds ?? record.inputEvidenceIds ?? null,
    severitySnapshot: meta?.severitySnapshot ?? record.severitySnapshot ?? null,
  };
}
