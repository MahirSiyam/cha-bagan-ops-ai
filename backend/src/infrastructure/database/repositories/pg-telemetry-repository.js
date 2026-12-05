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

    async appendObservations(observations) {
      if (observations.length === 0) return { inserted: 0, duplicates: 0 };
      return withPgErrorMapping(async () => {
        // One statement per batch; (run_id, observation_key) conflicts are idempotent no-ops.
        const payload = observations.map((o) => ({
          run_id: o.runId,
          observation_key: o.observationKey,
          request_key: o.requestKey,
          observed_at: o.observedAt,
          service_id: o.serviceId,
          route: o.route,
          outcome: o.outcome,
          status_code: o.statusCode,
          attempt_number: o.attemptNumber,
          is_canary: o.isCanary,
          mesh_rejected: o.meshRejected,
          on_edge_path: o.onEdgePath,
          latency_ms: o.latencyMs,
          trace_id: o.traceId,
          raw: o.raw ?? {},
        }));
        const result = await query(
          executor,
          `insert into ops.request_observations (
             run_id, observation_key, request_key, observed_at, service_id, route, outcome,
             status_code, attempt_number, is_canary, mesh_rejected, on_edge_path, latency_ms,
             trace_id, raw
           )
           select x.run_id, x.observation_key, x.request_key, x.observed_at, x.service_id,
                  x.route, x.outcome, x.status_code, x.attempt_number, x.is_canary,
                  x.mesh_rejected, x.on_edge_path, x.latency_ms, x.trace_id, x.raw
           from jsonb_to_recordset($1::jsonb) as x(
             run_id uuid, observation_key text, request_key text, observed_at timestamptz,
             service_id text, route text, outcome text, status_code integer,
             attempt_number integer, is_canary boolean, mesh_rejected boolean,
             on_edge_path boolean, latency_ms numeric, trace_id text, raw jsonb
           )
           on conflict (run_id, observation_key) do nothing
           returning id`,
          [JSON.stringify(payload)],
        );
        const inserted = result.rowCount ?? result.rows.length;
        return { inserted, duplicates: observations.length - inserted };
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
      /** @type {unknown[]} */
      const params = [runId];
      const clauses = ['run_id = $1'];
      if (filter.serviceId) {
        params.push(filter.serviceId);
        clauses.push(`service_id = $${params.length}`);
      }
      if (filter.from) {
        params.push(filter.from);
        clauses.push(`observed_at >= $${params.length}::timestamptz`);
      }
      if (filter.to) {
        params.push(filter.to);
        clauses.push(`observed_at <= $${params.length}::timestamptz`);
      }
      // Default cap — unbounded loads on live poll runs hang correlate (100k+ rows).
      const limitRaw = Number(filter.limit);
      const limit =
        Number.isFinite(limitRaw) && limitRaw > 0
          ? Math.min(limitRaw, 2000)
          : 500;
      const result = await query(
        executor,
        `select * from ops.request_observations
         where ${clauses.join(' and ')}
         order by observed_at desc
         limit ${limit}`,
        params,
      );
      return result.rows.map(mapObservation);
    },
  };
}
