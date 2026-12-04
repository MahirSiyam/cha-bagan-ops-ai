import { toUtcIso } from '../../domain/value-objects/time.js';

/**
 * Change-event adapter backed by trusted, already-persisted configuration history
 * (`ops.config_revisions` + `ops.controller_states`). Driven adapter only: it
 * normalizes rows into the ChangeEvent port contract and makes no decisions.
 *
 * - Always run-scoped via `runId` or `incidentId` (resolved to its run); with neither
 *   it returns nothing, so evidence from other runs never leaks into safety or
 *   attribution decisions.
 *
 * @param {{ pool: { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> } | null }} options
 * @returns {import('../../application/ports/out/change-event.js').ChangeEvent}
 */
export function createPgConfigChangeAdapter(options) {
  return {
    async listChanges(query) {
      if (!options.pool) {
        return [];
      }

      // Configuration history is run-scoped. Without a run/incident scope we return
      // nothing rather than leak revisions from unrelated scenario runs.
      const scopeSql = (index) =>
        query.runId
          ? `and x.run_id = $${index}::uuid`
          : `and x.run_id = (select run_id from ops.incidents where id = $${index}::uuid)`;
      const scopeValue = query.runId ?? query.incidentId;
      if (!scopeValue) {
        return [];
      }

      const params = [query.service, query.from, query.to, scopeValue];
      const runClause = scopeSql(4);

      const revisions = await options.pool.query(
        `select x.id, x.run_id, x.evidence_id, x.field_path, x.previous_value, x.current_value,
                x.commit_sha, x.author, x.principal_type, x.merger, x.committed_at,
                x.message, x.is_emergency, x.emergency_record_id,
                o.kind as object_kind, o.name as object_name, o.service_id
           from ops.config_revisions x
           join ops.config_objects o on o.id = x.object_id
          where o.service_id = $1 and x.committed_at between $2 and $3 ${runClause}
          order by x.committed_at asc`,
        params,
      );

      // Controller ownership is current state, not an event: take the latest observation
      // per (object, controller) up to the end of the window, regardless of its start.
      const controllerParams = [query.service, query.to, scopeValue];
      const controllerRunClause = scopeSql(3);
      const controllers = await options.pool.query(
        `select distinct on (x.object_id, x.controller)
                x.id, x.run_id, x.evidence_id, x.controller, x.self_heal, x.sync_allowed,
                x.observed_at, o.kind as object_kind, o.name as object_name, o.service_id
           from ops.controller_states x
           join ops.config_objects o on o.id = x.object_id
          where o.service_id = $1 and x.observed_at <= $2 ${controllerRunClause}
          order by x.object_id, x.controller, x.observed_at desc`,
        controllerParams,
      );

      const revisionRecords = revisions.rows.map((row) => {
        const committedAt = toUtcIso(row.committed_at);
        const diff = {
          [row.field_path]: {
            previous: row.previous_value,
            current: row.current_value,
          },
        };
        return {
          id: String(row.id),
          evidenceId: String(row.evidence_id),
          service: query.service,
          serviceId: row.service_id,
          type: 'GIT_COMMIT',
          timestamp: committedAt,
          committedAt,
          summary: row.message,
          commitSha: row.commit_sha,
          author: row.author,
          principalType: row.principal_type,
          objectKind: row.object_kind,
          objectName: row.object_name,
          diff,
          isEmergency: Boolean(row.is_emergency),
          emergencyRecordId: row.emergency_record_id ?? undefined,
          metadata: {
            commitSha: row.commit_sha,
            author: row.author,
            principalType: row.principal_type,
            merger: row.merger,
            objectKind: row.object_kind,
            objectName: row.object_name,
            fieldPath: row.field_path,
            isEmergency: Boolean(row.is_emergency),
            emergencyRecordId: row.emergency_record_id ?? null,
          },
        };
      });

      const controllerRecords = controllers.rows.map((row) => {
        const observedAt = toUtcIso(row.observed_at);
        return {
          id: String(row.id),
          evidenceId: String(row.evidence_id),
          service: query.service,
          serviceId: row.service_id,
          type: 'CONTROLLER',
          timestamp: observedAt,
          summary: `${row.controller} controls ${row.object_kind}/${row.object_name} (selfHeal=${row.self_heal})`,
          author: row.controller,
          principalType: 'CONTROLLER',
          // A self-healing controller will revert manual edits: ownership, not a human.
          controllerOwned: Boolean(row.self_heal),
          gitOpsOwner: row.self_heal ? row.controller : undefined,
          objectKind: row.object_kind,
          objectName: row.object_name,
          metadata: {
            controller: row.controller,
            selfHeal: Boolean(row.self_heal),
            syncAllowed: row.sync_allowed,
            controllerOwned: Boolean(row.self_heal),
            gitOpsOwner: row.self_heal ? row.controller : null,
          },
        };
      });

      return [...revisionRecords, ...controllerRecords].sort((a, b) =>
        String(a.timestamp).localeCompare(String(b.timestamp)),
      );
    },
  };
}
