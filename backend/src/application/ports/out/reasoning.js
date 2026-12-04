/**
 * Output port: provider-independent LLM / reasoning integration.
 * Adapters must normalize vendor output via an Anti-Corruption Layer.
 * The LLM SDK must exist only inside the reasoning infrastructure adapter.
 *
 * LLM adapters must never execute infrastructure actions or write incident state.
 *
 * @typedef {object} ReasoningRequest
 * @property {string} prompt
 * @property {Record<string, unknown>} [context]
 * @property {string} [correlationId]
 *
 * @typedef {object} ReasoningHypothesis
 * @property {string} statement
 * @property {number} [confidence]
 * @property {string[]} [evidenceRefs]
 *
 * @typedef {object} ReasoningResult
 * @property {ReasoningHypothesis[]} hypotheses
 * @property {string} [rawNormalizedSummary]
 * @property {Record<string, unknown>} [metadata]
 *
 * @typedef {object} InvestigationRequest
 * @property {string} incidentId
 * @property {string} serviceId
 * @property {string} [categoryHint]
 * @property {import('../../../domain/engines/evidence-correlation.engine.js').EvidenceBundle} evidenceBundle
 * @property {string} [correlationId]
 * @property {Record<string, unknown>} [anomaly]
 *
 * @typedef {object} AttributionProposal
 * @property {'ATTRIBUTED'|'NEEDS_REVIEW'} attributionStatus
 * @property {object} candidate
 * @property {string} rawOutput
 * @property {object} modelInfo
 * @property {string[]} inputEvidenceIds
 * @property {string} inputDigest
 * @property {number} latencyMs
 * @property {string|null} error
 * @property {boolean} usedFallback
 * @property {'structural_ok'|'structural_fail'|'provider_error'|'fallback'} validationOutcome
 *
 * @typedef {object} Reasoning
 * @property {(request: ReasoningRequest) => Promise<ReasoningResult>} propose
 * @property {(request: InvestigationRequest) => Promise<AttributionProposal>} investigate
 */

export {};
