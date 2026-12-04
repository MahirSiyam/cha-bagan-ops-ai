import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {Record<string, unknown>} row
 */
function mapOutbox(row) {
  return {
    id: String(row.id),
    eventType: String(row.event_type),
    aggregateId: String(row.aggregate_id),
    dedupeKey: String(row.dedupe_key),
    payload: /** @type {Record<string, unknown>} */ (row.payload ?? {}),
    status: /** @type {any} */ (row.status),
    attempts: Number(row.attempts),
    availableAt: new Date(/** @type {string|Date} */ (row.available_at)).toISOString(),
    lockedUntil: row.locked_until
      ? new Date(/** @type {string|Date} */ (row.locked_until)).toISOString()
      : null,
    createdAt: new Date(/** @type {string|Date} */ (row.created_at)).toISOString(),
    processedAt: row.processed_at
      ? new Date(/** @type {string|Date} */ (row.processed_at)).toISOString()
      : null,
  };
}

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/outbox-repository.js').OutboxRepository}
 */
export function createPgOutboxRepository(executor) {
  return {
    async enqueue(event) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.outbox_events (
             id, event_type, aggregate_id, dedupe_key, payload, status, attempts, available_at
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5::jsonb,
             coalesce($6, 'PENDING'), coalesce($7, 0), coalesce($8::timestamptz, now())
           )
           returning *`,
          [
            event.id ?? null,
            event.eventType,
            event.aggregateId,
            event.dedupeKey,
            JSON.stringify(event.payload ?? {}),
            event.status ?? 'PENDING',
            event.attempts ?? 0,
            event.availableAt ?? null,
          ],
        );
        return mapOutbox(result.rows[0]);
      });
    },

    async findById(id) {
      const result = await query(
        executor,
        `select * from ops.outbox_events where id = $1`,
        [id],
      );
      return result.rows[0] ? mapOutbox(result.rows[0]) : null;
    },

    async findByDedupeKey(dedupeKey) {
      const result = await query(
        executor,
        `select * from ops.outbox_events where dedupe_key = $1`,
        [dedupeKey],
      );
      return result.rows[0] ? mapOutbox(result.rows[0]) : null;
    },

    async claim(options) {
      const limit = options.limit ?? 10;
      const leaseMs = options.leaseMs ?? 30_000;
      const nowIso = options.nowIso ?? new Date().toISOString();
      return withPgErrorMapping(async () => {
        // Atomic claim via SKIP LOCKED — prevents concurrent duplicate workers.
        const result = await query(
          executor,
          `with ready as (
             select id from ops.outbox_events
             where status in ('PENDING','PROCESSING')
               and available_at <= $1::timestamptz
               and (locked_until is null or locked_until <= $1::timestamptz)
             order by available_at
             for update skip locked
             limit $2
           )
           update ops.outbox_events o
              set status = 'PROCESSING',
                  attempts = o.attempts + 1,
                  locked_until = $1::timestamptz + ($3::text || ' milliseconds')::interval
             from ready
            where o.id = ready.id
           returning o.*`,
          [nowIso, limit, String(leaseMs)],
        );
        return result.rows.map(mapOutbox);
      });
    },

    async update(id, patch) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `update ops.outbox_events set
             status = coalesce($2, status),
             attempts = coalesce($3, attempts),
             available_at = coalesce($4::timestamptz, available_at),
             locked_until = $5,
             processed_at = coalesce($6::timestamptz, processed_at)
           where id = $1
           returning *`,
          [
            id,
            patch.status ?? null,
            patch.attempts ?? null,
            patch.availableAt ?? null,
            patch.lockedUntil ?? null,
            patch.processedAt ?? null,
          ],
        );
        return result.rows[0] ? mapOutbox(result.rows[0]) : null;
      });
    },
  };
}
