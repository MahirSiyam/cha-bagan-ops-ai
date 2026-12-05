import { randomUUID } from 'node:crypto';
import { classifyError } from '../../domain/engines/error-classification.engine.js';
import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';
import { createCorrelateEvidence } from './correlate-evidence.js';
import { createValidateAttribution } from './validate-attribution.js';

/**
 * InvestigateIncident — R2 workflow orchestration.
 * AI proposes; this use case validates and persists analysis/attribution.
 * The LLM never writes incident state directly.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   evidence: import('../ports/out/evidence-repository.js').EvidenceRepository,
 *   reasoning: import('../ports/out/reasoning.js').Reasoning,
 *   attributions?: import('../ports/out/attribution-repository.js').AttributionRepository | null,
 *   aiAnalysis?: import('../ports/out/ai-analysis-repository.js').AiAnalysisRepository | null,
 *   telemetry?: import('../ports/out/telemetry-repository.js').TelemetryRepository | null,
 *   changeEvent?: import('../ports/out/change-event.js').ChangeEvent | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 *   runEvidenceCorrelation?: ((input: any) => Promise<any>) | null,
 * }} deps
 */
export function createInvestigateIncident(deps) {
  const correlate = createCorrelateEvidence({
    evidence: deps.evidence,
    telemetry: deps.telemetry,
    changeEvent: deps.changeEvent,
  });
  const validate = createValidateAttribution();

  /**
   * @param {{
   *   incidentId: string,
   *   windowStart?: string,
   *   windowEnd?: string,
   *   requestKey?: string,
   *   traceId?: string,
   *   anomaly?: Record<string, unknown>,
   *   persist?: boolean,
   * }} input
   */
  return async function investigateIncident(input) {
    if (!deps.incidents) {
      throw new DependencyUnavailableError('Incident store unavailable');
    }
    if (!deps.reasoning) {
      throw new DependencyUnavailableError('Reasoning port unavailable');
    }

    const incident = await deps.incidents.findById(input.incidentId);
    if (!incident) {
      throw new NotFoundError(`Incident ${input.incidentId} not found`);
    }

    const windowEnd = input.windowEnd ?? deps.clock.nowIso();
    // Default window opens 15 minutes before the incident was detected (not before
    // "now"), so investigating an older incident still sees the evidence around it.
    const detectedMs = Date.parse(incident.detectedAt);
    const anchorMs = Number.isNaN(detectedMs)
      ? Date.parse(windowEnd)
      : Math.min(detectedMs, Date.parse(windowEnd));
    const windowStart =
      input.windowStart ?? new Date(anchorMs - 15 * 60_000).toISOString();

    // R9: build a persisted evidence investigation between observation and attribution.
    // Soft-fail to legacy correlateEvidence so R1–R8 remain functional if R9 store is unavailable.
    /** @type {any} */
    let r9Result = null;
    if (deps.runEvidenceCorrelation) {
      try {
        r9Result = await deps.runEvidenceCorrelation({
          incidentId: incident.id,
          windowStart,
          windowEnd,
          requestIds: input.requestKey ? [input.requestKey] : undefined,
          traceIds: input.traceId ? [input.traceId] : undefined,
          anomalyType: incident.category,
        });
      } catch {
        r9Result = null;
      }
    }

    const { bundle } = r9Result?.legacyBundle
      ? { bundle: r9Result.legacyBundle }
      : await correlate({
          runId: incident.runId,
          serviceId: incident.serviceId,
          windowStart,
          windowEnd,
          requestKey: input.requestKey,
          traceId: input.traceId,
        });

    const analysisId = randomUUID();
    const startedAt = deps.clock.nowIso();

    if (input.persist !== false && deps.aiAnalysis) {
      await deps.aiAnalysis.save({
        id: analysisId,
        incidentId: incident.id,
        model: 'pending',
        inputDigest: 'pending',
        inputEvidenceIds: bundle.matchedEvidenceIds,
        status: 'RUNNING',
        rawOutput: null,
        validatedOutput: null,
        validationErrors: null,
        errorMessage: null,
        startedAt,
        completedAt: null,
        durationMs: null,
        inputTokens: null,
        outputTokens: null,
      });
    }

    const proposal = await deps.reasoning.investigate({
      incidentId: incident.id,
      serviceId: incident.serviceId,
      evidenceBundle: bundle,
      anomaly: input.anomaly ?? {
        category: incident.category,
        summary: incident.summary,
        fingerprint: incident.fingerprint,
      },
      correlationId: analysisId,
    });

    // Structural failures already marked NEEDS_REVIEW by adapter; always run semantic checks
    // when we have a candidate shaped like attribution output.
    const candidate = normalizeCandidate(proposal.candidate, incident.id);
    const semantic = await validate({
      candidate,
      incidentId: incident.id,
      symptomaticServiceId: incident.serviceId,
      bundle,
      knownEvidenceIds: bundle.matchedEvidenceIds,
      revisionsById: Object.fromEntries(
        bundle.configRevisions.map((item) => [
          String(item.payload?.commitSha ?? item.payload?.commit_sha ?? item.id),
          item,
        ]),
      ),
    });

    const classification = classifyError({
      logSignals: collectPayloadSignals(bundle),
      proposedCategory: semantic.candidate.category,
      proposedMechanism: semantic.candidate.mechanism ?? semantic.candidate.cause?.mechanism,
    });

    const finalStatus = semantic.ok ? 'ATTRIBUTED' : 'NEEDS_REVIEW';
    const createsInfrastructureIncident =
      classification.category !== 'USER_ERROR' &&
      classification.createsInfrastructureIncident;

    /** @type {import('../ports/out/attribution-repository.js').AttributionRecord|null} */
    let attribution = null;
    const completedAt = deps.clock.nowIso();

    if (input.persist !== false) {
      if (deps.aiAnalysis) {
        await deps.aiAnalysis.save({
          id: analysisId,
          incidentId: incident.id,
          model: String(proposal.modelInfo?.model ?? 'unknown'),
          inputDigest: proposal.inputDigest,
          inputEvidenceIds: proposal.inputEvidenceIds,
          status:
            finalStatus === 'ATTRIBUTED'
              ? 'SUCCEEDED'
              : proposal.validationOutcome === 'provider_error'
                ? 'FAILED'
                : 'NEEDS_REVIEW',
          rawOutput: proposal.rawOutput,
          validatedOutput: {
            ...semantic.candidate,
            attribution_status: finalStatus,
            missing_evidence: semantic.missingEvidence,
            createsInfrastructureIncident,
          },
          validationErrors: semantic.errors.length ? semantic.errors : null,
          errorMessage: proposal.error,
          startedAt,
          completedAt,
          durationMs: proposal.latencyMs,
          inputTokens: null,
          outputTokens: null,
        });
      }

      if (deps.attributions && finalStatus === 'ATTRIBUTED') {
        let causeType = mapCauseType(semantic.candidate);
        const revisionId = semantic.candidate.cause?.revision_id ?? null;
        // DB requires revision_id for CONFIGURATION proposed/confirmed attributions.
        if (causeType === 'CONFIGURATION' && !revisionId) {
          causeType = 'UNKNOWN';
        }
        attribution = await deps.attributions.save({
          id: randomUUID(),
          runId: incident.runId,
          incidentId: incident.id,
          analysisId,
          revisionId,
          causeType,
          status: 'PROPOSED',
          causalServiceId: semantic.candidate.cause?.causal_service ?? null,
          causalComponent:
            semantic.candidate.cause?.causal_component ??
            semantic.candidate.cause?.object_kind ??
            null,
          explanation: semantic.candidate.summary,
          ruledOut: semantic.candidate.ruled_out_alternatives ?? [],
          missingEvidence: semantic.missingEvidence,
          reviewerId: null,
          reviewedAt: null,
          reviewNote: null,
        });
      }

      // Lifecycle: DETECTED → ATTRIBUTING → ATTRIBUTED | NEEDS_REVIEW.
      // decision_status stays PENDING until human review (CONFIRMED/REJECTED).
      // LLM adapter never writes incident state — only this use case does.
      let next = { ...incident };
      if (incident.status === 'DETECTED') {
        next = {
          ...next,
          status: 'ATTRIBUTING',
          statusEnteredAt: completedAt,
          updatedAt: completedAt,
          version: next.version + 1,
        };
        await deps.incidents.save(next);
      }

      await deps.incidents.save({
        ...next,
        category: classification.category,
        decisionStatus: 'PENDING',
        status: finalStatus === 'ATTRIBUTED' ? 'ATTRIBUTED' : 'NEEDS_REVIEW',
        statusEnteredAt: completedAt,
        updatedAt: completedAt,
        version: next.version + 1,
      });

      if (deps.audit) {
        await deps.audit.append({
          incidentId: incident.id,
          eventType: 'attribution.investigated',
          actorId: null,
          actorLabel: proposal.usedFallback ? 'reasoning-fallback' : 'reasoning-llm',
          entityType: 'ai_analysis_run',
          entityId: analysisId,
          note: `Investigation ${finalStatus}; validation=${proposal.validationOutcome}`,
          beforeState: null,
          afterState: {
            attributionStatus: finalStatus,
            semanticErrors: semantic.errors,
            createsInfrastructureIncident,
            modelInfo: proposal.modelInfo,
            latencyMs: proposal.latencyMs,
            inputDigest: proposal.inputDigest,
            inputEvidenceIds: proposal.inputEvidenceIds,
          },
        });
      }
    }

    return {
      incidentId: incident.id,
      analysisId,
      attributionStatus: finalStatus,
      category: classification.category,
      createsInfrastructureIncident,
      summary: semantic.candidate.summary,
      cause: semantic.candidate.cause ?? null,
      evidenceIds: semantic.candidate.evidence_ids ?? [],
      ruledOutAlternatives: semantic.candidate.ruled_out_alternatives ?? [],
      missingEvidence: semantic.missingEvidence,
      uncertainty: semantic.candidate.uncertainty ?? 'HIGH',
      semanticErrors: semantic.errors,
      proposal,
      attribution,
      bundle,
    };
  };
}

/**
 * @param {object} candidate
 * @param {string} incidentId
 */
function normalizeCandidate(candidate, incidentId) {
  if (!candidate || typeof candidate !== 'object') {
    return {
      incident_id: incidentId,
      category: 'UNKNOWN',
      attribution_status: 'NEEDS_REVIEW',
      summary: 'Empty candidate',
      cause: null,
      evidence_ids: [],
      ruled_out_alternatives: [],
      missing_evidence: ['empty_candidate'],
      uncertainty: 'HIGH',
    };
  }
  return {
    ...candidate,
    incident_id: candidate.incident_id ?? incidentId,
    attribution_status: candidate.attribution_status ?? 'NEEDS_REVIEW',
    evidence_ids: candidate.evidence_ids ?? [],
    ruled_out_alternatives: candidate.ruled_out_alternatives ?? [],
    missing_evidence: candidate.missing_evidence ?? [],
  };
}

/**
 * @param {import('../../domain/engines/evidence-correlation.engine.js').EvidenceBundle} bundle
 */
function collectPayloadSignals(bundle) {
  /** @type {string[]} */
  const signals = [];
  for (const item of [
    ...bundle.logs,
    ...bundle.metrics,
    ...bundle.traces,
    ...bundle.other,
  ]) {
    const payload = item.payload ?? {};
    for (const value of Object.values(payload)) {
      if (typeof value === 'string') signals.push(value);
    }
  }
  return signals;
}

/**
 * @param {object} candidate
 */
function mapCauseType(candidate) {
  const mechanism = candidate.mechanism ?? candidate.cause?.mechanism;
  if (candidate.cause?.object_kind || candidate.cause?.field) {
    return 'CONFIGURATION';
  }
  if (mechanism === 'CANARY_FAILURE') return 'CANARY';
  if (mechanism === 'ISOLATED_POD_FAILURE') return 'POD';
  if (
    mechanism === 'HOST_EJECTION' ||
    mechanism === 'RATE_LIMIT_SHEDDING' ||
    mechanism === 'CONNECTION_POOL_OVERFLOW' ||
    mechanism === 'PENDING_REQUEST_OVERFLOW'
  ) {
    return 'TRAFFIC_CONTROL';
  }
  if (
    mechanism === 'UPSTREAM_APPLICATION_FAILURE' ||
    mechanism === 'DEADLINE_EXCEEDED'
  ) {
    return 'DEPENDENCY';
  }
  return 'UNKNOWN';
}
