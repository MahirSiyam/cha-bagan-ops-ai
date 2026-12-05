import {
  correlateBodySchema,
  evidenceBundleContractSchema,
  parseOrThrow,
} from '../validation/evidence-correlation-schemas.js';

/**
 * R9 evidence correlation HTTP adapter — use cases only, no direct telemetry I/O.
 * @param {{
 *   runEvidenceCorrelation: (input: any) => Promise<any>,
 *   retrieveEvidenceInvestigation: ReturnType<import('../../../application/use-cases/retrieve-evidence-investigation.js').createRetrieveEvidenceInvestigation>,
 * }} deps
 */
export function createEvidenceCorrelationController(deps) {
  return {
    async correlate(req, res) {
      const body = parseOrThrow(correlateBodySchema, req.body ?? {});
      const incidentId = String(req.params.incidentId);
      try {
        const result = await deps.runEvidenceCorrelation({
          incidentId,
          ...body,
        });
        // Validate contract shape without failing the whole investigation if optional fields drift.
        const parsed = evidenceBundleContractSchema.safeParse(result.contract);
        res.status(200).json({
          investigation: result.investigation,
          bundle: result.bundle,
          contract: parsed.success ? parsed.data : result.contract,
          contractValid: parsed.success,
          graph: result.graph,
          gaps: result.gaps,
          queries: result.queries,
          orphans: result.orphans,
        });
      } catch (error) {
        // Surface actionable detail for operators/debugging (still goes through error handler).
        const err = error instanceof Error ? error : new Error(String(error));
        /** @type {any} */ (err).status =
          /** @type {any} */ (error)?.status ??
          /** @type {any} */ (error)?.httpStatus ??
          500;
        /** @type {any} */ (err).code =
          /** @type {any} */ (error)?.code ?? 'EVIDENCE_CORRELATION_FAILED';
        // Prefer original message over generic INTERNAL_ERROR masking for this path.
        if (/** @type {any} */ (err).status === 500) {
          /** @type {any} */ (err).status = 502;
        }
        throw err;
      }
    },

    async getIncidentEvidence(req, res) {
      const incidentId = String(req.params.incidentId);
      const summary =
        await deps.retrieveEvidenceInvestigation.getIncidentEvidenceSummary({
          incidentId,
        });
      res.status(200).json(summary);
    },

    async getGraph(req, res) {
      const incidentId = String(req.params.incidentId);
      const graph = await deps.retrieveEvidenceInvestigation.getGraph({ incidentId });
      res.status(200).json(graph ?? { graph: { nodes: [], edges: [] } });
    },

    async getGaps(req, res) {
      const incidentId = String(req.params.incidentId);
      const gaps = await deps.retrieveEvidenceInvestigation.listGaps({ incidentId });
      res.status(200).json({ items: gaps });
    },

    async getBundles(req, res) {
      const incidentId = String(req.params.incidentId);
      const bundles = await deps.retrieveEvidenceInvestigation.listBundles({
        incidentId,
      });
      res.status(200).json({ items: bundles });
    },

    async getQueries(req, res) {
      const incidentId = String(req.params.incidentId);
      const queries = await deps.retrieveEvidenceInvestigation.listQueries({
        incidentId,
      });
      res.status(200).json({ items: queries });
    },

    async getQueryById(req, res) {
      const queryId = String(req.params.queryId);
      const query = await deps.retrieveEvidenceInvestigation.getQuery({ queryId });
      res.status(200).json(query);
    },

    async getEvidenceProvenance(req, res) {
      const evidenceId = String(req.params.evidenceId);
      const provenance =
        await deps.retrieveEvidenceInvestigation.getEvidenceProvenance({
          evidenceId,
        });
      res.status(200).json(provenance);
    },
  };
}
