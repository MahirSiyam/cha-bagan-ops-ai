import { query } from '../sql.js';
import { mapIncident } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/incident-repository.js').IncidentRepository}
 */
export function createPgIncidentRepository(executor) {
  return {
    async findById(id) {
      const result = await query(
        executor,
        `select * from ops.incidents where id = $1`,
        [id],
      );
      return result.rows[0] ? mapIncident(result.rows[0]) : null;
    },

    async findOpenByFingerprint(runId, fingerprint) {
      const result = await query(
        executor,
        `select * from ops.incidents
         where run_id = $1 and fingerprint = $2 and status <> 'RESOLVED'
         limit 1`,
        [runId, fingerprint],
      );
      return result.rows[0] ? mapIncident(result.rows[0]) : null;
    },

    async findLatestByFingerprint(runId, fingerprint) {
      const result = await query(
        executor,
        `select * from ops.incidents
         where run_id = $1 and fingerprint = $2
         order by detected_at desc limit 1`,
        [runId, fingerprint],
      );
      return result.rows[0] ? mapIncident(result.rows[0]) : null;
    },

    async list(filter = {}) {
      /** @type {unknown[]} */
      const params = [];
      const clauses = [];
      if (filter.runId) {
        params.push(filter.runId);
        clauses.push(`run_id = $${params.length}`);
      }
      if (filter.status) {
        params.push(filter.status);
        clauses.push(`status = $${params.length}::ops.incident_status`);
      }
      if (filter.serviceId) {
        params.push(filter.serviceId);
        clauses.push(`service_id = $${params.length}`);
      }
      const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
      const result = await query(
        executor,
        `select * from ops.incidents ${where} order by detected_at desc`,
        params,
      );
      return result.rows.map(mapIncident);
    },

    async save(incident) {
      return withPgErrorMapping(async () => {
        const existing = await this.findById(incident.id);
        if (!existing) {
          const result = await query(
            executor,
            `insert into ops.incidents (
               id, run_id, service_id, summary, fingerprint, category, severity,
               severity_reason, status, decision_status, recurrence_of, detected_at
             ) values (
               coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5,
               $6::ops.error_category, $7::ops.severity, $8,
               'DETECTED'::ops.incident_status, $9, $10, $11
             )
             returning *`,
            [
              incident.id ?? null,
              incident.runId,
              incident.serviceId,
              incident.summary,
              incident.fingerprint,
              incident.category,
              incident.severity,
              incident.severityReason,
              incident.decisionStatus,
              incident.recurrenceOf,
              incident.detectedAt,
            ],
          );
          return mapIncident(result.rows[0]);
        }

        const result = await query(
          executor,
          `update ops.incidents set
             summary = $2,
             category = $3::ops.error_category,
             severity = $4::ops.severity,
             severity_reason = $5,
             status = $6::ops.incident_status,
             decision_status = $7,
             recurrence_of = $8
           where id = $1
           returning *`,
          [
            incident.id,
            incident.summary,
            incident.category,
            incident.severity,
            incident.severityReason,
            incident.status,
            incident.decisionStatus,
            incident.recurrenceOf,
          ],
        );
        return mapIncident(result.rows[0]);
      });
    },
  };
}
