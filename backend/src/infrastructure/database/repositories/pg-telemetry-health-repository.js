import { query } from '../sql.js';

/**
 * @param {import('pg').Pool|import('pg').PoolClient} executor
 * @returns {import('../../../application/ports/out/telemetry-health.js').TelemetryHealthRepository}
 */
export function createPgTelemetryHealthRepository(executor) {
  return {
    async saveSnapshot(snapshot) {
      const result = await query(
        executor,
        `insert into ops.telemetry_health_snapshots (
           captured_at, platform_state, sources, freshness, lag_ms,
           attribution_allowed, recovering_since, details
         ) values ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8::jsonb)
         returning *`,
        [
          snapshot.capturedAt,
          snapshot.platformState,
          JSON.stringify(snapshot.sources ?? []),
          JSON.stringify(snapshot.freshness ?? {}),
          snapshot.lagMs,
          snapshot.attributionAllowed,
          snapshot.recoveringSince,
          JSON.stringify({ ...(snapshot.details ?? {}), reasons: snapshot.reasons ?? [] }),
        ],
      );
      return mapSnapshot(result.rows[0]);
    },

    async listSnapshots(limit = 50) {
      const result = await query(
        executor,
        `select * from ops.telemetry_health_snapshots order by captured_at desc limit $1`,
        [limit],
      );
      return result.rows.map(mapSnapshot);
    },

    async latestSnapshot() {
      const result = await query(
        executor,
        `select * from ops.telemetry_health_snapshots order by captured_at desc limit 1`,
      );
      return result.rows[0] ? mapSnapshot(result.rows[0]) : null;
    },

    async appendQualityEvent(event) {
      const result = await query(
        executor,
        `insert into ops.telemetry_quality_events (
           id, run_id, occurred_at, code, severity, service_id, message, details
         ) values (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8::jsonb)
         returning *`,
        [
          event.id ?? null,
          event.runId ?? null,
          event.occurredAt,
          event.code,
          event.severity,
          event.serviceId ?? null,
          event.message,
          JSON.stringify(event.details ?? {}),
        ],
      );
      return mapQuality(result.rows[0]);
    },

    async listQualityEvents(filter = {}) {
      const params = [];
      const clauses = [];
      if (filter.code) {
        params.push(filter.code);
        clauses.push(`code = $${params.length}`);
      }
      if (filter.runId) {
        params.push(filter.runId);
        clauses.push(`run_id = $${params.length}`);
      }
      const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
      params.push(filter.limit ?? 100);
      const result = await query(
        executor,
        `select * from ops.telemetry_quality_events ${where}
         order by occurred_at desc limit $${params.length}`,
        params,
      );
      return result.rows.map(mapQuality);
    },

    async recordGap(gap) {
      const result = await query(
        executor,
        `insert into ops.telemetry_gaps (
           id, run_id, source, service_id, gap_start, gap_end, reason, permanent
         ) values (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8)
         returning *`,
        [
          gap.id ?? null,
          gap.runId ?? null,
          gap.source,
          gap.serviceId ?? null,
          gap.gapStart,
          gap.gapEnd,
          gap.reason,
          gap.permanent !== false,
        ],
      );
      return mapGap(result.rows[0]);
    },

    async listGaps(filter = {}) {
      const params = [];
      const clauses = [];
      if (filter.runId) {
        params.push(filter.runId);
        clauses.push(`run_id = $${params.length}`);
      }
      if (filter.source) {
        params.push(filter.source);
        clauses.push(`source = $${params.length}`);
      }
      const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
      params.push(filter.limit ?? 100);
      const result = await query(
        executor,
        `select * from ops.telemetry_gaps ${where}
         order by gap_start desc limit $${params.length}`,
        params,
      );
      return result.rows.map(mapGap);
    },

    async saveCollectionRun(row) {
      const result = await query(
        executor,
        `insert into ops.telemetry_collection_runs (
           id, run_id, started_at, finished_at, platform_state,
           collector_status, prometheus_status, loki_status, tempo_status,
           reasons, duplicates_suppressed, rejected_observations, notes
         ) values (
           coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5,
           $6, $7, $8, $9, $10::jsonb, $11, $12, $13
         ) returning *`,
        [
          row.id ?? null,
          row.runId ?? null,
          row.startedAt,
          row.finishedAt ?? null,
          row.platformState,
          row.collectorStatus,
          row.prometheusStatus,
          row.lokiStatus,
          row.tempoStatus,
          JSON.stringify(row.reasons ?? []),
          row.duplicatesSuppressed ?? 0,
          row.rejectedObservations ?? 0,
          row.notes ?? null,
        ],
      );
      return mapCollectionRun(result.rows[0]);
    },

    async listCollectionRuns(limit = 50) {
      const result = await query(
        executor,
        `select * from ops.telemetry_collection_runs order by started_at desc limit $1`,
        [limit],
      );
      return result.rows.map(mapCollectionRun);
    },

    async upsertCheckpoint(key, watermark, sampleAt = null) {
      await query(
        executor,
        `insert into ops.telemetry_ingestion_checkpoints (
           run_id, source, service_id, watermark, first_sample_at, last_success_at, updated_at
         ) values ($1, $2, $3, $4::timestamptz, coalesce($5::timestamptz, $4::timestamptz), now(), now())
         on conflict (run_id, source, service_id) do update set
           watermark = greatest(ops.telemetry_ingestion_checkpoints.watermark, excluded.watermark),
           first_sample_at = coalesce(ops.telemetry_ingestion_checkpoints.first_sample_at, excluded.first_sample_at),
           last_success_at = now(),
           updated_at = now()`,
        [key.runId, key.source, key.serviceId ?? '*', watermark, sampleAt],
      );
    },

    async getCheckpoint(key) {
      const result = await query(
        executor,
        `select watermark, first_sample_at
           from ops.telemetry_ingestion_checkpoints
          where run_id = $1 and source = $2 and service_id = $3`,
        [key.runId, key.source, key.serviceId ?? '*'],
      );
      if (!result.rows[0]) return null;
      return {
        watermark: new Date(result.rows[0].watermark).toISOString(),
        firstSampleAt: result.rows[0].first_sample_at
          ? new Date(result.rows[0].first_sample_at).toISOString()
          : null,
      };
    },
  };
}

/** @param {any} row */
function mapSnapshot(row) {
  const details = row.details ?? {};
  return {
    id: row.id,
    capturedAt: new Date(row.captured_at).toISOString(),
    platformState: row.platform_state,
    sources: row.sources ?? [],
    freshness: row.freshness ?? {},
    lagMs: row.lag_ms,
    attributionAllowed: row.attribution_allowed,
    recoveringSince: row.recovering_since
      ? new Date(row.recovering_since).toISOString()
      : null,
    reasons: details.reasons ?? [],
    details,
  };
}

/** @param {any} row */
function mapQuality(row) {
  return {
    id: row.id,
    runId: row.run_id,
    occurredAt: new Date(row.occurred_at).toISOString(),
    code: row.code,
    severity: row.severity,
    serviceId: row.service_id,
    message: row.message,
    details: row.details ?? {},
  };
}

/** @param {any} row */
function mapGap(row) {
  return {
    id: row.id,
    runId: row.run_id,
    source: row.source,
    serviceId: row.service_id,
    gapStart: new Date(row.gap_start).toISOString(),
    gapEnd: new Date(row.gap_end).toISOString(),
    reason: row.reason,
    permanent: row.permanent,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** @param {any} row */
function mapCollectionRun(row) {
  return {
    id: row.id,
    runId: row.run_id,
    startedAt: new Date(row.started_at).toISOString(),
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    platformState: row.platform_state,
    collectorStatus: row.collector_status,
    prometheusStatus: row.prometheus_status,
    lokiStatus: row.loki_status,
    tempoStatus: row.tempo_status,
    reasons: row.reasons ?? [],
    duplicatesSuppressed: row.duplicates_suppressed,
    rejectedObservations: row.rejected_observations,
    notes: row.notes,
  };
}
