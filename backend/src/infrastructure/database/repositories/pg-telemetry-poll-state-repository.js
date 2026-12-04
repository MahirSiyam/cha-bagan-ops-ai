import { query } from '../sql.js';

/** @param {Record<string, any>} row */
function iso(value) {
  return value == null ? null : new Date(value).toISOString();
}

/** @param {Record<string, any>} row */
function mapExecution(row) {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    serviceId: String(row.service_id),
    workerId: String(row.worker_id),
    startedAt: /** @type {string} */ (iso(row.started_at)),
    finishedAt: iso(row.finished_at),
    windowStart: iso(row.window_start),
    windowEnd: iso(row.window_end),
    status: row.status,
    metricSeries: Number(row.metric_series),
    logEntries: Number(row.log_entries),
    observationsStored: Number(row.observations_stored),
    observationsDuplicate: Number(row.observations_duplicate),
    observationsInsufficient: Number(row.observations_insufficient),
    detection: row.detection ?? {},
    warnings: row.warnings ?? [],
    error: row.error ?? null,
  };
}

/** @param {Record<string, any>} row */
function mapHealth(row) {
  return {
    source: row.source,
    status: row.status,
    lastCheckedAt: /** @type {string} */ (iso(row.last_checked_at)),
    lastSuccessAt: iso(row.last_success_at),
    lastError: row.last_error ?? null,
    consecutiveFailures: Number(row.consecutive_failures),
    latencyMs: row.latency_ms == null ? null : Number(row.latency_ms),
  };
}

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/telemetry-poll-state-repository.js').TelemetryPollStateRepository}
 */
export function createPgTelemetryPollStateRepository(executor) {
  return {
    async getCheckpoint(runId, serviceId, source) {
      const result = await query(
        executor,
        `select * from ops.telemetry_poll_checkpoints
          where run_id = $1 and service_id = $2 and source = $3`,
        [runId, serviceId, source],
      );
      const row = result.rows[0];
      return row
        ? {
            runId: String(row.run_id),
            serviceId: String(row.service_id),
            source: row.source,
            watermark: /** @type {string} */ (iso(row.watermark)),
            firstSampleAt: iso(row.first_sample_at),
            lastSuccessAt: /** @type {string} */ (iso(row.last_success_at)),
          }
        : null;
    },

    async saveCheckpoint(checkpoint) {
      // Monotonic upsert: the watermark can only move forward; first_sample_at is write-once.
      const result = await query(
        executor,
        `insert into ops.telemetry_poll_checkpoints
           (run_id, service_id, source, watermark, first_sample_at, last_success_at, updated_at)
         values ($1, $2, $3, $4, $5, now(), now())
         on conflict (run_id, service_id, source) do update set
           watermark = greatest(ops.telemetry_poll_checkpoints.watermark, excluded.watermark),
           first_sample_at = coalesce(ops.telemetry_poll_checkpoints.first_sample_at, excluded.first_sample_at),
           last_success_at = now(),
           updated_at = now()
         returning *`,
        [
          checkpoint.runId,
          checkpoint.serviceId,
          checkpoint.source,
          checkpoint.watermark,
          checkpoint.firstSampleAt ?? null,
        ],
      );
      const row = result.rows[0];
      return {
        runId: String(row.run_id),
        serviceId: String(row.service_id),
        source: row.source,
        watermark: /** @type {string} */ (iso(row.watermark)),
        firstSampleAt: iso(row.first_sample_at),
        lastSuccessAt: /** @type {string} */ (iso(row.last_success_at)),
      };
    },

    async startExecution(execution) {
      const result = await query(
        executor,
        `insert into ops.telemetry_poll_executions
           (run_id, service_id, worker_id, started_at, window_start, window_end, status)
         values ($1, $2, $3, $4, $5, $6, $7)
         returning *`,
        [
          execution.runId,
          execution.serviceId,
          execution.workerId,
          execution.startedAt,
          execution.windowStart,
          execution.windowEnd,
          execution.status,
        ],
      );
      return mapExecution(result.rows[0]);
    },

    async failOrphanedExecutions(runId, serviceId, reason) {
      const result = await query(
        executor,
        `update ops.telemetry_poll_executions
            set status = 'FAILED', finished_at = greatest(now(), started_at), error = $3
          where run_id = $1 and service_id = $2 and status = 'RUNNING'
            and finished_at is null`,
        [runId, serviceId, reason],
      );
      return result.rowCount ?? 0;
    },

    async finishExecution(id, patch) {
      const result = await query(
        executor,
        `update ops.telemetry_poll_executions set
           finished_at = greatest(coalesce($2, now()), started_at),
           status = coalesce($3, status),
           window_start = coalesce($4, window_start),
           window_end = coalesce($5, window_end),
           metric_series = coalesce($6, metric_series),
           log_entries = coalesce($7, log_entries),
           observations_stored = coalesce($8, observations_stored),
           observations_duplicate = coalesce($9, observations_duplicate),
           observations_insufficient = coalesce($10, observations_insufficient),
           detection = coalesce($11::jsonb, detection),
           warnings = coalesce($12::jsonb, warnings),
           error = $13
         where id = $1
         returning *`,
        [
          id,
          patch.finishedAt ?? null,
          patch.status ?? null,
          patch.windowStart ?? null,
          patch.windowEnd ?? null,
          patch.metricSeries ?? null,
          patch.logEntries ?? null,
          patch.observationsStored ?? null,
          patch.observationsDuplicate ?? null,
          patch.observationsInsufficient ?? null,
          patch.detection == null ? null : JSON.stringify(patch.detection),
          patch.warnings == null ? null : JSON.stringify(patch.warnings),
          patch.error ?? null,
        ],
      );
      return mapExecution(result.rows[0]);
    },

    async listExecutions(filter = {}) {
      /** @type {unknown[]} */
      const params = [];
      const clauses = [];
      if (filter.runId) {
        params.push(filter.runId);
        clauses.push(`run_id = $${params.length}`);
      }
      if (filter.serviceId) {
        params.push(filter.serviceId);
        clauses.push(`service_id = $${params.length}`);
      }
      params.push(Math.min(Math.max(filter.limit ?? 50, 1), 500));
      const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
      const result = await query(
        executor,
        `select * from ops.telemetry_poll_executions ${where}
          order by started_at desc limit $${params.length}`,
        params,
      );
      return result.rows.map(mapExecution);
    },

    async recordSourceHealth(record) {
      const result = await query(
        executor,
        `insert into ops.telemetry_source_health
           (source, status, last_checked_at, last_success_at, last_error, consecutive_failures, latency_ms)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (source) do update set
           status = excluded.status,
           last_checked_at = excluded.last_checked_at,
           last_success_at = coalesce(excluded.last_success_at, ops.telemetry_source_health.last_success_at),
           last_error = excluded.last_error,
           consecutive_failures = case when $8 then 0 else ops.telemetry_source_health.consecutive_failures + 1 end,
           latency_ms = excluded.latency_ms
         returning *`,
        [
          record.source,
          record.ok ? 'UP' : 'DOWN',
          record.at,
          record.ok ? record.at : null,
          record.ok ? null : (record.error ?? 'unavailable'),
          record.ok ? 0 : 1,
          record.latencyMs ?? null,
          record.ok,
        ],
      );
      return mapHealth(result.rows[0]);
    },

    async listSourceHealth() {
      const result = await query(
        executor,
        `select * from ops.telemetry_source_health order by source`,
      );
      return result.rows.map(mapHealth);
    },

    async tryAcquireLease(lease) {
      // Atomic: insert, or take over only when the existing lease is expired or already ours.
      const result = await query(
        executor,
        `insert into ops.worker_leases (lease_key, holder, acquired_at, expires_at)
         values ($1, $2, $3::timestamptz, $3::timestamptz + ($4::text || ' milliseconds')::interval)
         on conflict (lease_key) do update set
           holder = excluded.holder,
           acquired_at = excluded.acquired_at,
           expires_at = excluded.expires_at
         where ops.worker_leases.expires_at <= $3::timestamptz
            or ops.worker_leases.holder = excluded.holder
         returning holder`,
        [lease.key, lease.holder, lease.now, String(Math.round(lease.ttlMs))],
      );
      return result.rows.length === 1 && result.rows[0].holder === lease.holder;
    },

    async releaseLease(lease) {
      await query(
        executor,
        `delete from ops.worker_leases where lease_key = $1 and holder = $2`,
        [lease.key, lease.holder],
      );
    },
  };
}
