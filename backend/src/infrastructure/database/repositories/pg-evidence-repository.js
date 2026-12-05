import { query } from '../sql.js';
import { mapEvidence } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/evidence-repository.js').EvidenceRepository}
 */
export function createPgEvidenceRepository(executor) {
  return {
    async append(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.evidence_records (
             id, run_id, kind, source, source_key, service_id, observed_at,
             window_start, window_end, trace_id, span_id, request_key,
             query_locator, payload, content_digest
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3::ops.evidence_kind, $4, $5, $6, $7,
             $8, $9, $10, $11, $12, $13::jsonb, $14::jsonb, $15
           )
           returning *`,
          [
            record.id ?? null,
            record.runId,
            record.kind,
            record.source,
            record.sourceKey,
            record.serviceId,
            record.observedAt,
            record.windowStart,
            record.windowEnd,
            record.traceId,
            record.spanId,
            record.requestKey,
            JSON.stringify(record.queryLocator ?? {}),
            JSON.stringify(record.payload ?? {}),
            record.contentDigest,
          ],
        );
        return mapEvidence(result.rows[0]);
      });
    },

    async findById(id) {
      const result = await query(
        executor,
        `select * from ops.evidence_records where id = $1`,
        [id],
      );
      return result.rows[0] ? mapEvidence(result.rows[0]) : null;
    },

    async listByRun(runId, filter = {}) {
      /** @type {unknown[]} */
      const params = [runId];
      const clauses = ['run_id = $1'];
      if (filter.kind) {
        params.push(filter.kind);
        clauses.push(`kind = $${params.length}::ops.evidence_kind`);
      }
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
      const limit =
        Number.isFinite(Number(filter.limit)) && Number(filter.limit) > 0
          ? Math.min(Number(filter.limit), 2000)
          : null;
      const limitSql = limit ? ` limit ${limit}` : '';
      // Truncate fat payloads — full METRIC/LOG blobs made interactive correlate ~25s+.
      const result = await query(
        executor,
        `select id, run_id, kind, source, source_key, service_id, observed_at,
                window_start, window_end, trace_id, span_id, request_key,
                query_locator, content_digest, created_at,
                case
                  when octet_length(coalesce(payload, '{}'::jsonb)::text) > 2500
                  then jsonb_build_object(
                    'kind', payload->>'kind',
                    'query', coalesce(payload->>'query', query_locator->>'expression'),
                    'message', left(coalesce(payload->>'message', payload->>'body', ''), 240),
                    'exemplarTraceId', coalesce(
                      payload#>>'{exemplar,traceId}',
                      payload#>>'{samples,0,exemplar,traceId}'
                    ),
                    'parentSpanId', coalesce(
                      payload->>'parentSpanId',
                      payload->>'parent_span_id'
                    ),
                    'truncated', left(coalesce(payload->>'truncated', ''), 200),
                    'truncateded', true
                  )
                  else coalesce(payload, '{}'::jsonb)
                end as payload
         from ops.evidence_records
         where ${clauses.join(' and ')}
         order by observed_at desc${limitSql}`,
        params,
      );
      return result.rows.map(mapEvidence);
    },
  };
}
