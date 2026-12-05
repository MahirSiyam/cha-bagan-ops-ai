import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * Read-side use cases for R9 investigation artifacts.
 *
 * @param {{
 *   investigations: import('../ports/out/evidence-investigation-repository.js').EvidenceInvestigationRepository,
 *   evidence?: import('../ports/out/evidence-repository.js').EvidenceRepository | null,
 * }} deps
 */
export function createRetrieveEvidenceInvestigation(deps) {
  return {
    /**
     * @param {{ incidentId: string }} input
     */
    async getLatestBundle(input) {
      ensureRepo(deps);
      if (typeof deps.investigations.findLatestBundle === 'function') {
        return deps.investigations.findLatestBundle(input.incidentId);
      }
      const bundles = await deps.investigations.listBundles(input.incidentId, {
        limit: 1,
      });
      return bundles[0] ?? null;
    },

    /**
     * @param {{ incidentId: string }} input
     */
    async listBundles(input) {
      ensureRepo(deps);
      return deps.investigations.listBundles(input.incidentId, { limit: 10 });
    },

    /**
     * @param {{ incidentId: string }} input
     */
    async getGraph(input) {
      ensureRepo(deps);
      const bundle = await this.getLatestBundle(input);
      if (!bundle) return null;
      return {
        investigationId: bundle.investigationId,
        bundleId: bundle.id,
        status: bundle.status,
        graph: bundle.graph,
      };
    },

    /**
     * @param {{ incidentId: string }} input
     */
    async listGaps(input) {
      ensureRepo(deps);
      const inv = await deps.investigations.findLatestInvestigation(input.incidentId);
      if (!inv) return [];
      return deps.investigations.listGaps(inv.id);
    },

    /**
     * @param {{ incidentId: string }} input
     */
    async listQueries(input) {
      ensureRepo(deps);
      const inv = await deps.investigations.findLatestInvestigation(input.incidentId);
      if (!inv) return [];
      return deps.investigations.listQueries(inv.id);
    },

    /**
     * @param {{ queryId: string }} input
     */
    async getQuery(input) {
      ensureRepo(deps);
      const q = await deps.investigations.findQueryById(input.queryId);
      if (!q) throw new NotFoundError(`Evidence query ${input.queryId} not found`);
      return q;
    },

    /**
     * @param {{ evidenceId: string }} input
     */
    async getEvidenceProvenance(input) {
      ensureRepo(deps);
      if (!deps.evidence) {
        throw new DependencyUnavailableError('Evidence store unavailable');
      }
      const record = await deps.evidence.findById(input.evidenceId);
      if (!record) {
        throw new NotFoundError(`Evidence ${input.evidenceId} not found`);
      }

      // Find queries that reference this evidence id across investigations.
      // In-memory / PG: scan latest by matching evidence_ids — callers pass incident when known.
      return {
        evidence: record,
        queryLocator: record.queryLocator,
        originatingQueries: [],
        note: 'Query references are listed per investigation via /evidence/queries',
      };
    },

    /**
     * @param {{ incidentId: string }} input
     */
    async getIncidentEvidenceSummary(input) {
      ensureRepo(deps);
      const inv = await deps.investigations.findLatestInvestigation(input.incidentId);
      const rawBundle = inv ? await this.getLatestBundle(input) : null;
      const queries = inv ? await deps.investigations.listQueries(inv.id) : [];
      const gaps = inv
        ? (await deps.investigations.listGaps(inv.id)).slice(0, 60)
        : [];
      // Summary omits full correlation rows — graph edges live on the bundle.
      return {
        investigation: inv,
        bundle: slimBundleForSummary(rawBundle),
        queries,
        gaps,
        correlations: [],
      };
    },
  };
}

/**
 * Keep the incident panel payload small — fat evidence/graph JSONB hung the UI fetch.
 * @param {any} bundle
 */
function slimBundleForSummary(bundle) {
  if (!bundle) return null;
  const evidence = bundle.evidence ?? {};
  const graph = bundle.graph ?? {};
  return {
    ...bundle,
    evidence: {
      metrics: Array.isArray(evidence.metrics) ? evidence.metrics.slice(0, 12) : [],
      logs: Array.isArray(evidence.logs) ? evidence.logs.slice(0, 12) : [],
      traces: Array.isArray(evidence.traces) ? evidence.traces.slice(0, 12) : [],
      configuration_revisions: Array.isArray(evidence.configuration_revisions)
        ? evidence.configuration_revisions.slice(0, 8)
        : Array.isArray(evidence.configurationRevisions)
          ? evidence.configurationRevisions.slice(0, 8)
          : [],
    },
    verifiedRelationships: Array.isArray(bundle.verifiedRelationships)
      ? bundle.verifiedRelationships.slice(0, 40)
      : [],
    candidateAssociations: Array.isArray(bundle.candidateAssociations)
      ? bundle.candidateAssociations.slice(0, 40)
      : [],
    evidenceGaps: Array.isArray(bundle.evidenceGaps)
      ? bundle.evidenceGaps.slice(0, 40)
      : [],
    queryReferences: Array.isArray(bundle.queryReferences)
      ? bundle.queryReferences.slice(0, 20)
      : [],
    graph: {
      nodes: Array.isArray(graph.nodes) ? graph.nodes.slice(0, 80) : [],
      edges: Array.isArray(graph.edges) ? graph.edges.slice(0, 120) : [],
      meta: graph.meta ?? undefined,
    },
  };
}

/** @param {any} deps */
function ensureRepo(deps) {
  if (!deps.investigations) {
    throw new DependencyUnavailableError('Evidence investigation store unavailable');
  }
}
