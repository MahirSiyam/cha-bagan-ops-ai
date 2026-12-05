/**
 * Deterministic evidence completeness for investigation bundles (R9).
 * Status is policy-based — never LLM confidence.
 *
 * @typedef {'COMPLETE'|'PARTIAL'|'INSUFFICIENT'|'CONFLICTING'} BundleStatus
 *
 * @typedef {object} CompletenessAssessment
 * @property {BundleStatus} status
 * @property {string[]} availableSignals
 * @property {string[]} missingSignals
 * @property {string[]} blockingGaps
 * @property {string[]} verifiedRelationships
 * @property {string[]} unverifiedAssociations
 * @property {string[]} contradictoryObservations
 * @property {Record<string, boolean>} sourceAvailability
 * @property {{ executed: number, planned: number, coverageRatio: number }} queryCoverage
 * @property {string[]} requiredOperatorInput
 * @property {string[]} notes
 */

/**
 * @param {{
 *   evidence: import('./evidence-correlation.engine.js').EvidenceItem[],
 *   gaps?: import('./evidence-correlation-strategies.engine.js').CorrelationGap[],
 *   verifiedRelationships?: Array<{ relationshipType: string }>,
 *   candidateAssociations?: Array<{ relationshipType: string }>,
 *   sourceAvailability?: Record<string, boolean>,
 *   queryBudget?: { executedQueries: number, remainingQueries: number, budgetExhausted: boolean },
 *   plannedQueryCount?: number,
 *   requireTrace?: boolean,
 *   requireMetrics?: boolean,
 *   requireLogs?: boolean,
 * }} input
 * @returns {CompletenessAssessment}
 */
export function assessEvidenceCompleteness(input) {
  const evidence = input.evidence ?? [];
  const kinds = new Set(evidence.map((e) => String(e.kind).toUpperCase()));
  const availableSignals = [...kinds];

  /** @type {string[]} */
  const missingSignals = [];
  if (input.requireMetrics !== false && !kinds.has('METRIC') && !kinds.has('REQUEST')) {
    missingSignals.push('METRIC_OR_REQUEST');
  }
  if (input.requireLogs !== false && !kinds.has('LOG') && !kinds.has('REQUEST')) {
    missingSignals.push('LOG_OR_REQUEST');
  }
  if (input.requireTrace && !kinds.has('TRACE')) {
    missingSignals.push('TRACE');
  }

  const gaps = input.gaps ?? [];
  const blockingGaps = gaps
    .filter((g) => g.attributionImpact === 'BLOCKING')
    .map((g) => g.gapType);
  const ambiguous = gaps.filter((g) => g.gapType === 'AMBIGUOUS_SERVICE_IDENTITY');
  const conflictingLabels = gaps.filter((g) => g.gapType === 'CONFLICTING_LABELS');

  const sourceAvailability = {
    metrics: input.sourceAvailability?.metrics ?? true,
    logs: input.sourceAvailability?.logs ?? true,
    traces: input.sourceAvailability?.traces ?? true,
    ...input.sourceAvailability,
  };

  for (const [name, ok] of Object.entries(sourceAvailability)) {
    if (ok === false) missingSignals.push(`SOURCE_UNAVAILABLE:${name}`);
  }

  if (input.queryBudget?.budgetExhausted) {
    missingSignals.push('QUERY_BUDGET_EXHAUSTED');
  }

  const verifiedRelationships = (input.verifiedRelationships ?? []).map(
    (r) => r.relationshipType,
  );
  const unverifiedAssociations = (input.candidateAssociations ?? []).map(
    (r) => r.relationshipType,
  );

  /** @type {string[]} */
  const contradictoryObservations = [];
  if (conflictingLabels.length > 0) {
    contradictoryObservations.push('CONFLICTING_LABELS');
  }

  /** @type {string[]} */
  const requiredOperatorInput = [];
  if (ambiguous.length > 0) {
    requiredOperatorInput.push('RESOLVE_SERVICE_IDENTITY');
  }
  if (blockingGaps.length > 0) {
    requiredOperatorInput.push('REVIEW_BLOCKING_GAPS');
  }

  const planned = input.plannedQueryCount ?? input.queryBudget?.executedQueries ?? 0;
  const executed = input.queryBudget?.executedQueries ?? 0;
  const coverageRatio = planned > 0 ? executed / planned : evidence.length > 0 ? 1 : 0;

  /** @type {string[]} */
  const notes = [];
  if (input.queryBudget?.budgetExhausted) {
    notes.push('Query budget exhausted — bundle may be incomplete');
  }

  /** @type {import('./evidence-completeness.engine.js').BundleStatus} */
  let status = 'COMPLETE';

  if (contradictoryObservations.length > 0 || conflictingLabels.length > 0) {
    status = 'CONFLICTING';
  } else if (
    evidence.length === 0 ||
    (missingSignals.includes('METRIC_OR_REQUEST') &&
      missingSignals.includes('LOG_OR_REQUEST') &&
      missingSignals.includes('TRACE'))
  ) {
    status = 'INSUFFICIENT';
  } else if (
    blockingGaps.length > 0 ||
    missingSignals.includes('QUERY_BUDGET_EXHAUSTED') ||
    missingSignals.some((s) => s.startsWith('SOURCE_UNAVAILABLE')) ||
    (input.requireTrace && missingSignals.includes('TRACE')) ||
    missingSignals.length > 0
  ) {
    // Optional gaps alone → PARTIAL; total absence of all signals already INSUFFICIENT.
    status = evidence.length === 0 ? 'INSUFFICIENT' : 'PARTIAL';
  }

  // Mandatory vs optional: MISSING_EXEMPLAR / MISSING_REQUEST_ID alone stay COMPLETE/PARTIAL.
  const onlyOptionalGaps =
    gaps.length > 0 &&
    gaps.every((g) =>
      ['MISSING_EXEMPLAR', 'MISSING_REQUEST_ID', 'INFORMATIONAL'].includes(g.gapType) ||
      g.attributionImpact === 'INFORMATIONAL' ||
      g.attributionImpact === 'NON_BLOCKING',
    );
  if (
    status === 'PARTIAL' &&
    onlyOptionalGaps &&
    !missingSignals.some((s) => s.startsWith('SOURCE_UNAVAILABLE')) &&
    !input.queryBudget?.budgetExhausted &&
    evidence.length > 0 &&
    !input.requireTrace
  ) {
    status = kinds.has('REQUEST') || (kinds.has('METRIC') && kinds.has('LOG'))
      ? 'COMPLETE'
      : 'PARTIAL';
  }

  return {
    status,
    availableSignals,
    missingSignals: [...new Set(missingSignals)],
    blockingGaps: [...new Set(blockingGaps)],
    verifiedRelationships: [...new Set(verifiedRelationships)],
    unverifiedAssociations: [...new Set(unverifiedAssociations)],
    contradictoryObservations,
    sourceAvailability,
    queryCoverage: {
      executed,
      planned,
      coverageRatio,
    },
    requiredOperatorInput,
    notes,
  };
}

/**
 * Assemble the R10-facing evidence bundle contract (domain shape, no Zod).
 * @param {{
 *   incidentId: string,
 *   investigationId: string,
 *   scope: Record<string, unknown>,
 *   evidence: {
 *     metrics: unknown[],
 *     logs: unknown[],
 *     traces: unknown[],
 *     configuration_revisions: unknown[],
 *   },
 *   verifiedRelationships: unknown[],
 *   candidateAssociations: unknown[],
 *   evidenceGaps: unknown[],
 *   queryReferences: unknown[],
 *   completeness: CompletenessAssessment,
 *   queryBudget: { executedQueries: number, remainingQueries: number, budgetExhausted: boolean },
 *   graph?: unknown,
 * }} input
 */
export function buildEvidenceBundleContract(input) {
  return {
    incident_id: input.incidentId,
    investigation_id: input.investigationId,
    status: input.completeness.status,
    scope: input.scope,
    evidence: input.evidence,
    verified_relationships: input.verifiedRelationships,
    candidate_associations: input.candidateAssociations,
    evidence_gaps: input.evidenceGaps,
    query_references: input.queryReferences,
    completeness: {
      available_signals: input.completeness.availableSignals,
      missing_signals: input.completeness.missingSignals,
      blocking_gaps: input.completeness.blockingGaps,
      verified_relationships: input.completeness.verifiedRelationships,
      unverified_associations: input.completeness.unverifiedAssociations,
      contradictory_observations: input.completeness.contradictoryObservations,
      source_availability: input.completeness.sourceAvailability,
      query_coverage: input.completeness.queryCoverage,
      required_operator_input: input.completeness.requiredOperatorInput,
    },
    query_budget: {
      executed_queries: input.queryBudget.executedQueries,
      remaining_queries: input.queryBudget.remainingQueries,
      budget_exhausted: input.queryBudget.budgetExhausted,
    },
    graph: input.graph ?? { nodes: [], edges: [] },
  };
}
