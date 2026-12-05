import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/evidence-investigation-repository.js').EvidenceInvestigationRepository}
 */
export function createPgEvidenceInvestigationRepository(executor) {
  return {
    async saveInvestigation(row) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.evidence_investigations (
             id, incident_id, run_id, service_id, routes, merchant_id,
             window_start, window_end, anomaly_type, slo_evaluation_id,
             dependency_graph, telemetry_availability, query_budget, status, version
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5::jsonb, $6,
             $7, $8, $9, $10::uuid, $11::jsonb, $12::jsonb, $13::jsonb, $14, $15
           ) returning *`,
          [
            row.id ?? null,
            row.incidentId,
            row.runId,
            row.serviceId,
            JSON.stringify(row.routes ?? []),
            row.merchantId,
            row.windowStart,
            row.windowEnd,
            row.anomalyType,
            row.sloEvaluationId,
            JSON.stringify(row.dependencyGraph ?? {}),
            JSON.stringify(row.telemetryAvailability ?? {}),
            JSON.stringify(row.queryBudget ?? {}),
            row.status,
            row.version,
          ],
        );
        return mapInvestigation(result.rows[0]);
      });
    },

    async findInvestigationById(id) {
      const result = await query(
        executor,
        `select * from ops.evidence_investigations where id = $1`,
        [id],
      );
      return result.rows[0] ? mapInvestigation(result.rows[0]) : null;
    },

    async findLatestInvestigation(incidentId) {
      const result = await query(
        executor,
        `select * from ops.evidence_investigations
          where incident_id = $1
          order by version desc
          limit 1`,
        [incidentId],
      );
      return result.rows[0] ? mapInvestigation(result.rows[0]) : null;
    },

    async updateInvestigation(patch) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `update ops.evidence_investigations set
             status = coalesce($2, status),
             query_budget = coalesce($3::jsonb, query_budget),
             telemetry_availability = coalesce($4::jsonb, telemetry_availability),
             updated_at = now()
           where id = $1
           returning *`,
          [
            patch.id,
            patch.status ?? null,
            patch.queryBudget ? JSON.stringify(patch.queryBudget) : null,
            patch.telemetryAvailability
              ? JSON.stringify(patch.telemetryAvailability)
              : null,
          ],
        );
        return mapInvestigation(result.rows[0]);
      });
    },

    async saveQuery(row) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.evidence_queries (
             id, investigation_id, incident_id, signal_type, adapter_name, data_source,
             query_expression, window_start, window_end, executed_at, result_count,
             duration_ms, status, error_details, ui_link, evidence_ids, metadata
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6,
             $7, $8, $9, coalesce($10::timestamptz, now()), $11,
             $12, $13, $14, $15, $16::text[], $17::jsonb
           ) returning *`,
          [
            row.id ?? null,
            row.investigationId,
            row.incidentId,
            row.signalType,
            row.adapterName,
            row.dataSource,
            row.queryExpression,
            row.windowStart,
            row.windowEnd,
            row.executedAt ?? null,
            row.resultCount ?? 0,
            row.durationMs ?? null,
            row.status,
            row.errorDetails ?? null,
            row.uiLink ?? null,
            row.evidenceIds ?? [],
            JSON.stringify(row.metadata ?? {}),
          ],
        );
        return mapQuery(result.rows[0]);
      });
    },

    async listQueries(investigationId) {
      const result = await query(
        executor,
        `select * from ops.evidence_queries
          where investigation_id = $1
          order by executed_at asc`,
        [investigationId],
      );
      return result.rows.map(mapQuery);
    },

    async findQueryById(queryId) {
      const result = await query(
        executor,
        `select * from ops.evidence_queries where id = $1`,
        [queryId],
      );
      return result.rows[0] ? mapQuery(result.rows[0]) : null;
    },

    async saveCorrelations(rows) {
      if (!rows?.length) return [];
      // Chunked multi-row insert — sequential round-trips to remote PG hung correlate.
      /** @type {any[]} */
      const saved = [];
      const chunkSize = 40;
      for (let offset = 0; offset < rows.length; offset += chunkSize) {
        const chunk = rows.slice(offset, offset + chunkSize);
        /** @type {unknown[]} */
        const params = [];
        const valueSql = chunk
          .map((row, i) => {
            const base = i * 10;
            params.push(
              row.investigationId,
              row.incidentId,
              row.relationshipType,
              row.sourceNodeId,
              row.targetNodeId,
              row.correlationMethod,
              row.supportingEvidenceIds ?? [],
              row.validationStatus,
              row.causalClaim,
              JSON.stringify(row.details ?? {}),
            );
            return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}::text[], $${base + 8}, $${base + 9}, $${base + 10}::jsonb)`;
          })
          .join(', ');
        const result = await query(
          executor,
          `insert into ops.evidence_correlations (
             investigation_id, incident_id, relationship_type, source_node_id, target_node_id,
             correlation_method, supporting_evidence_ids, validation_status, causal_claim, details
           ) values ${valueSql}
           on conflict (investigation_id, relationship_type, source_node_id, target_node_id, correlation_method)
           do nothing
           returning *`,
          params,
        );
        saved.push(...result.rows.map(mapCorrelation));
      }
      return saved;
    },

    async listCorrelations(investigationId) {
      const result = await query(
        executor,
        `select * from ops.evidence_correlations where investigation_id = $1`,
        [investigationId],
      );
      return result.rows.map(mapCorrelation);
    },

    async saveGaps(rows) {
      if (!rows?.length) return [];
      /** @type {any[]} */
      const saved = [];
      const chunkSize = 40;
      for (let offset = 0; offset < rows.length; offset += chunkSize) {
        const chunk = rows.slice(offset, offset + chunkSize);
        /** @type {unknown[]} */
        const params = [];
        const valueSql = chunk
          .map((row, i) => {
            const base = i * 11;
            params.push(
              row.investigationId,
              row.incidentId,
              row.gapType,
              row.affectedEvidenceIds ?? [],
              row.expectedRelationship ?? null,
              row.attemptedQueryId ?? null,
              row.reason,
              row.windowStart ?? null,
              row.windowEnd ?? null,
              row.attributionImpact,
              JSON.stringify(row.details ?? {}),
            );
            return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}::text[], $${base + 5}, $${base + 6}::uuid, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}::jsonb)`;
          })
          .join(', ');
        const result = await query(
          executor,
          `insert into ops.evidence_correlation_gaps (
             investigation_id, incident_id, gap_type, affected_evidence_ids,
             expected_relationship, attempted_query_id, reason, window_start, window_end,
             attribution_impact, details
           ) values ${valueSql}
           returning *`,
          params,
        );
        saved.push(...result.rows.map(mapGap));
      }
      return saved;
    },

    async listGaps(investigationId) {
      const result = await query(
        executor,
        `select * from ops.evidence_correlation_gaps where investigation_id = $1`,
        [investigationId],
      );
      return result.rows.map(mapGap);
    },

    async saveBundle(row) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.evidence_bundles (
             id, investigation_id, incident_id, version, status, scope, evidence,
             verified_relationships, candidate_associations, evidence_gaps,
             query_references, completeness, query_budget, graph
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6::jsonb, $7::jsonb,
             $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb
           ) returning *`,
          [
            row.id ?? null,
            row.investigationId,
            row.incidentId,
            row.version,
            row.status,
            JSON.stringify(row.scope ?? {}),
            JSON.stringify(row.evidence ?? {}),
            JSON.stringify(row.verifiedRelationships ?? []),
            JSON.stringify(row.candidateAssociations ?? []),
            JSON.stringify(row.evidenceGaps ?? []),
            JSON.stringify(row.queryReferences ?? []),
            JSON.stringify(row.completeness ?? {}),
            JSON.stringify(row.queryBudget ?? {}),
            JSON.stringify(row.graph ?? {}),
          ],
        );
        const bundle = mapBundle(result.rows[0]);
        const evidenceIds = (row.evidenceIds ?? []).filter(isUuid).slice(0, 80);
        if (evidenceIds.length && row.runId) {
          /** @type {unknown[]} */
          const params = [];
          const valueSql = evidenceIds
            .map((evidenceId, i) => {
              const base = i * 3;
              params.push(bundle.id, evidenceId, row.runId);
              return `($${base + 1}, $${base + 2}, $${base + 3}, 'INCLUDED')`;
            })
            .join(', ');
          await query(
            executor,
            `insert into ops.evidence_bundle_items (bundle_id, evidence_id, run_id, role)
             values ${valueSql}
             on conflict do nothing`,
            params,
          );
        }
        return bundle;
      });
    },

    async listBundles(incidentId, opts = {}) {
      const limitRaw = Number(opts.limit);
      const limit =
        Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 50) : 10;
      const result = await query(
        executor,
        `select * from ops.evidence_bundles
          where incident_id = $1
          order by version desc
          limit ${limit}`,
        [incidentId],
      );
      return result.rows.map(mapBundle);
    },

    async findLatestBundle(incidentId) {
      // Project a capped graph/evidence payload — full JSONB rows were ~200KB and ~15s on remote PG.
      const result = await query(
        executor,
        `select id, investigation_id, incident_id, version, status, scope,
                completeness, query_budget, created_at,
                jsonb_build_object(
                  'metrics', coalesce((
                    select jsonb_agg(e) from (
                      select e from jsonb_array_elements(coalesce(evidence->'metrics', '[]'::jsonb))
                        with ordinality as t(e, ord) where ord <= 12
                    ) s
                  ), '[]'::jsonb),
                  'logs', coalesce((
                    select jsonb_agg(e) from (
                      select e from jsonb_array_elements(coalesce(evidence->'logs', '[]'::jsonb))
                        with ordinality as t(e, ord) where ord <= 12
                    ) s
                  ), '[]'::jsonb),
                  'traces', coalesce((
                    select jsonb_agg(e) from (
                      select e from jsonb_array_elements(coalesce(evidence->'traces', '[]'::jsonb))
                        with ordinality as t(e, ord) where ord <= 12
                    ) s
                  ), '[]'::jsonb),
                  'configuration_revisions', coalesce((
                    select jsonb_agg(e) from (
                      select e from jsonb_array_elements(coalesce(
                        evidence->'configuration_revisions',
                        evidence->'configurationRevisions',
                        '[]'::jsonb
                      )) with ordinality as t(e, ord) where ord <= 8
                    ) s
                  ), '[]'::jsonb)
                ) as evidence,
                coalesce((
                  select jsonb_agg(e) from (
                    select e from jsonb_array_elements(coalesce(verified_relationships, '[]'::jsonb))
                      with ordinality as t(e, ord) where ord <= 40
                  ) s
                ), '[]'::jsonb) as verified_relationships,
                coalesce((
                  select jsonb_agg(e) from (
                    select e from jsonb_array_elements(coalesce(candidate_associations, '[]'::jsonb))
                      with ordinality as t(e, ord) where ord <= 40
                  ) s
                ), '[]'::jsonb) as candidate_associations,
                coalesce((
                  select jsonb_agg(e) from (
                    select e from jsonb_array_elements(coalesce(evidence_gaps, '[]'::jsonb))
                      with ordinality as t(e, ord) where ord <= 40
                  ) s
                ), '[]'::jsonb) as evidence_gaps,
                coalesce((
                  select jsonb_agg(e) from (
                    select e from jsonb_array_elements(coalesce(query_references, '[]'::jsonb))
                      with ordinality as t(e, ord) where ord <= 20
                  ) s
                ), '[]'::jsonb) as query_references,
                jsonb_build_object(
                  'nodes', coalesce((
                    select jsonb_agg(e) from (
                      select e from jsonb_array_elements(coalesce(graph->'nodes', '[]'::jsonb))
                        with ordinality as t(e, ord) where ord <= 80
                    ) s
                  ), '[]'::jsonb),
                  'edges', coalesce((
                    select jsonb_agg(e) from (
                      select e from jsonb_array_elements(coalesce(graph->'edges', '[]'::jsonb))
                        with ordinality as t(e, ord) where ord <= 120
                    ) s
                  ), '[]'::jsonb),
                  'meta', graph->'meta'
                ) as graph
         from ops.evidence_bundles
         where incident_id = $1
         order by version desc
         limit 1`,
        [incidentId],
      );
      return result.rows[0] ? mapBundle(result.rows[0]) : null;
    },

    async findBundleById(bundleId) {
      const result = await query(
        executor,
        `select * from ops.evidence_bundles where id = $1`,
        [bundleId],
      );
      return result.rows[0] ? mapBundle(result.rows[0]) : null;
    },

    async linkIncidentEvidence(input) {
      const evidenceIds = (input.evidenceIds ?? []).filter(isUuid).slice(0, 80);
      if (!evidenceIds.length) return;
      /** @type {unknown[]} */
      const params = [];
      const valueSql = evidenceIds
        .map((evidenceId, i) => {
          const base = i * 3;
          params.push(input.runId, input.incidentId, evidenceId);
          return `($${base + 1}, $${base + 2}, $${base + 3})`;
        })
        .join(', ');
      await query(
        executor,
        `insert into ops.incident_evidence (run_id, incident_id, evidence_id)
         values ${valueSql}
         on conflict do nothing`,
        params,
      );
    },
  };
}

/** @param {string} value */
function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value),
  );
}

/** @param {Record<string, unknown>} row */
function mapInvestigation(row) {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    runId: String(row.run_id),
    serviceId: String(row.service_id),
    routes: Array.isArray(row.routes) ? row.routes.map(String) : [],
    merchantId: row.merchant_id == null ? null : String(row.merchant_id),
    windowStart: new Date(/** @type {any} */ (row.window_start)).toISOString(),
    windowEnd: new Date(/** @type {any} */ (row.window_end)).toISOString(),
    anomalyType: row.anomaly_type == null ? null : String(row.anomaly_type),
    sloEvaluationId:
      row.slo_evaluation_id == null ? null : String(row.slo_evaluation_id),
    dependencyGraph: /** @type {Record<string, unknown>} */ (row.dependency_graph ?? {}),
    telemetryAvailability: /** @type {Record<string, unknown>} */ (
      row.telemetry_availability ?? {}
    ),
    queryBudget: /** @type {Record<string, unknown>} */ (row.query_budget ?? {}),
    status: String(row.status),
    version: Number(row.version),
    createdAt: new Date(/** @type {any} */ (row.created_at)).toISOString(),
    updatedAt: new Date(/** @type {any} */ (row.updated_at)).toISOString(),
  };
}

/** @param {Record<string, unknown>} row */
function mapQuery(row) {
  return {
    id: String(row.id),
    investigationId: String(row.investigation_id),
    incidentId: String(row.incident_id),
    signalType: String(row.signal_type),
    adapterName: String(row.adapter_name),
    dataSource: String(row.data_source),
    queryExpression: String(row.query_expression),
    windowStart: new Date(/** @type {any} */ (row.window_start)).toISOString(),
    windowEnd: new Date(/** @type {any} */ (row.window_end)).toISOString(),
    executedAt: new Date(/** @type {any} */ (row.executed_at)).toISOString(),
    resultCount: Number(row.result_count),
    durationMs: row.duration_ms == null ? null : Number(row.duration_ms),
    status: String(row.status),
    errorDetails: row.error_details == null ? null : String(row.error_details),
    uiLink: row.ui_link == null ? null : String(row.ui_link),
    evidenceIds: Array.isArray(row.evidence_ids)
      ? row.evidence_ids.map(String)
      : [],
    metadata: /** @type {Record<string, unknown>} */ (row.metadata ?? {}),
  };
}

/** @param {Record<string, unknown>} row */
function mapCorrelation(row) {
  return {
    id: String(row.id),
    investigationId: String(row.investigation_id),
    incidentId: String(row.incident_id),
    relationshipType: String(row.relationship_type),
    sourceNodeId: String(row.source_node_id),
    targetNodeId: String(row.target_node_id),
    correlationMethod: String(row.correlation_method),
    supportingEvidenceIds: Array.isArray(row.supporting_evidence_ids)
      ? row.supporting_evidence_ids.map(String)
      : [],
    validationStatus: String(row.validation_status),
    causalClaim: Boolean(row.causal_claim),
    details: /** @type {Record<string, unknown>} */ (row.details ?? {}),
    createdAt: new Date(/** @type {any} */ (row.created_at)).toISOString(),
  };
}

/** @param {Record<string, unknown>} row */
function mapGap(row) {
  return {
    id: String(row.id),
    investigationId: String(row.investigation_id),
    incidentId: String(row.incident_id),
    gapType: String(row.gap_type),
    affectedEvidenceIds: Array.isArray(row.affected_evidence_ids)
      ? row.affected_evidence_ids.map(String)
      : [],
    expectedRelationship:
      row.expected_relationship == null ? null : String(row.expected_relationship),
    attemptedQueryId:
      row.attempted_query_id == null ? null : String(row.attempted_query_id),
    reason: String(row.reason),
    windowStart: row.window_start
      ? new Date(/** @type {any} */ (row.window_start)).toISOString()
      : null,
    windowEnd: row.window_end
      ? new Date(/** @type {any} */ (row.window_end)).toISOString()
      : null,
    attributionImpact: String(row.attribution_impact),
    reviewStatus: String(row.review_status),
    details: /** @type {Record<string, unknown>} */ (row.details ?? {}),
    createdAt: new Date(/** @type {any} */ (row.created_at)).toISOString(),
  };
}

/** @param {Record<string, unknown>} row */
function mapBundle(row) {
  return {
    id: String(row.id),
    investigationId: String(row.investigation_id),
    incidentId: String(row.incident_id),
    version: Number(row.version),
    status: String(row.status),
    scope: /** @type {Record<string, unknown>} */ (row.scope ?? {}),
    evidence: /** @type {Record<string, unknown>} */ (row.evidence ?? {}),
    verifiedRelationships: Array.isArray(row.verified_relationships)
      ? row.verified_relationships
      : [],
    candidateAssociations: Array.isArray(row.candidate_associations)
      ? row.candidate_associations
      : [],
    evidenceGaps: Array.isArray(row.evidence_gaps) ? row.evidence_gaps : [],
    queryReferences: Array.isArray(row.query_references) ? row.query_references : [],
    completeness: /** @type {Record<string, unknown>} */ (row.completeness ?? {}),
    queryBudget: /** @type {Record<string, unknown>} */ (row.query_budget ?? {}),
    graph: /** @type {Record<string, unknown>} */ (row.graph ?? {}),
    createdAt: new Date(/** @type {any} */ (row.created_at)).toISOString(),
  };
}
