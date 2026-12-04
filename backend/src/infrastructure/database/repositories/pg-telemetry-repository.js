import { query } from '../sql.js';
import { mapObservation } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/telemetry-repository.js').TelemetryRepository}
 */
export function createPgTelemetryRepository(executor) {
  return {
    async appendObservation(observation) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.request_observations (
             id, run_id, observation_key, request_key, observed_at, service_id, route,
             outcome, status_code, attempt_number, is_canary, mesh_rejected, on_edge_path,
             latency_ms, trace_id, raw
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7,
             $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb
           )
           returning *`,
          [
            observation.id ?? null,
            observation.runId,
            observation.observationKey,
            observation.requestKey,
            observation.observedAt,
            observation.serviceId,
            observation.route,
            observation.outcome,
            observation.statusCode,
            observation.attemptNumber,
            observation.isCanary,
            observation.meshRejected,
            observation.onEdgePath,
            observation.latencyMs,
            observation.traceId,
            JSON.stringify(observation.raw ?? {}),
          ],
        );
        return mapObservation(result.rows[0]);
      });
    },

    async findByKey(runId, observationKey) {
      const result = await query(
        executor,
        `select * from ops.request_observations
         where run_id = $1 and observation_key = $2`,
        [runId, observationKey],
      );
      return result.rows[0] ? mapObservation(result.rows[0]) : null;
    },

    async listByRun(runId, filter = {}) {
      if (filter.serviceId) {
        const result = await query(
          executor,
          `select * from ops.request_observations
           where run_id = $1 and service_id = $2
           order by observed_at`,
          [runId, filter.serviceId],
        );
        return result.rows.map(mapObservation);
      }
      const result = await query(
        executor,
        `select * from ops.request_observations where run_id = $1 order by observed_at`,
        [runId],
      );
      return result.rows.map(mapObservation);
    },
  };
}
