import { createHash } from 'node:crypto';
import { classifyError } from '../../domain/engines/error-classification.engine.js';
import { isMeshTrafficMechanism } from '../../domain/policies/mesh-semantics.js';

/**
 * Deterministic fallback when the LLM is unavailable or rejected.
 * Never invents evidence IDs — only cites IDs present in the bundle.
 * Never writes incident state.
 *
 * @param {{ modelName?: string }} [options]
 * @returns {import('../../application/ports/out/reasoning.js').Reasoning}
 */
export function createFallbackReasoning(options = {}) {
  const modelName = options.modelName ?? 'deterministic-fallback';

  return {
    async propose(request) {
      return {
        hypotheses: [
          {
            statement:
              'Deterministic fallback: insufficient model output; route to human review',
            evidenceRefs: [],
          },
        ],
        rawNormalizedSummary: String(request.prompt ?? '').slice(0, 200),
        metadata: { model: modelName, usedFallback: true },
      };
    },

    async investigate(request) {
      const started = Date.now();
      const bundle = request.evidenceBundle;
      const evidenceIds = [...(bundle?.matchedEvidenceIds ?? [])];
      const inputDigest = digestBundle(bundle);

      const logSignals = collectSignals(bundle);
      const classification = classifyError({
        logSignals,
        responseFlags: logSignals,
        proposedMechanism: detectMechanism(logSignals),
      });

      const mechanism = detectMechanism(logSignals);
      const missing = [];
      if ((bundle?.metrics?.length ?? 0) === 0) missing.push('metrics');
      if ((bundle?.logs?.length ?? 0) === 0) missing.push('logs');
      if ((bundle?.traces?.length ?? 0) === 0) missing.push('traces');
      if ((bundle?.configRevisions?.length ?? 0) === 0) {
        missing.push('config_revisions');
      }

      /** @type {object} */
      let candidate;

      // Only ATTRIBUTED when we have real evidence and a clear mesh/user signal.
      if (
        evidenceIds.length > 0 &&
        (classification.category === 'MESH_TRAFFIC_EVENT' ||
          classification.category === 'USER_ERROR') &&
        missing.length === 0
      ) {
        candidate = {
          incident_id: request.incidentId,
          category: classification.category,
          attribution_status: 'ATTRIBUTED',
          summary: classification.rationale,
          cause: {
            affected_service: request.serviceId,
            causal_service: request.serviceId,
            causal_component: 'mesh-or-application',
            mechanism: mechanism ?? 'UNKNOWN',
          },
          evidence_ids: evidenceIds.slice(0, 8),
          ruled_out_alternatives: [
            {
              hypothesis: 'Unrelated configuration regression on a different service',
              reason: 'No supporting configuration revision evidence selected by fallback',
            },
          ],
          missing_evidence: [],
          uncertainty: 'MEDIUM',
          mechanism: mechanism ?? undefined,
        };

        if (
          mechanism &&
          isMeshTrafficMechanism(mechanism) &&
          candidate.category !== 'MESH_TRAFFIC_EVENT'
        ) {
          candidate.category = 'MESH_TRAFFIC_EVENT';
        }
      } else {
        candidate = {
          incident_id: request.incidentId,
          category: classification.category,
          attribution_status: 'NEEDS_REVIEW',
          summary:
            'Deterministic fallback abstained; evidence incomplete or ambiguous for attribution',
          cause: null,
          evidence_ids: evidenceIds.slice(0, 8),
          ruled_out_alternatives: [],
          missing_evidence:
            missing.length > 0 ? missing : ['ambiguous_or_insufficient_signals'],
          uncertainty: 'HIGH',
        };
      }

      // USER_ERROR: explain without creating infra incident — flagged in metadata.
      const createsInfrastructureIncident =
        classification.createsInfrastructureIncident;

      return {
        attributionStatus: candidate.attribution_status,
        candidate,
        rawOutput: JSON.stringify(candidate),
        modelInfo: {
          provider: 'deterministic',
          model: modelName,
          createsInfrastructureIncident,
        },
        inputEvidenceIds: evidenceIds,
        inputDigest,
        latencyMs: Date.now() - started,
        error: null,
        usedFallback: true,
        validationOutcome: 'fallback',
      };
    },
  };
}

/**
 * @param {object|undefined} bundle
 */
function collectSignals(bundle) {
  /** @type {string[]} */
  const signals = [];
  for (const item of [
    ...(bundle?.logs ?? []),
    ...(bundle?.metrics ?? []),
    ...(bundle?.traces ?? []),
    ...(bundle?.other ?? []),
  ]) {
    const payload = item.payload ?? {};
    for (const value of Object.values(payload)) {
      if (typeof value === 'string') signals.push(value.toLowerCase());
    }
    if (typeof payload.message === 'string') {
      signals.push(payload.message.toLowerCase());
    }
    if (typeof payload.signal === 'string') {
      signals.push(payload.signal.toLowerCase());
    }
  }
  return signals;
}

/**
 * @param {string[]} signals
 * @returns {string|null}
 */
function detectMechanism(signals) {
  const joined = signals.join(' ');
  if (joined.includes('maxconnections') || joined.includes('connection pool')) {
    return 'CONNECTION_POOL_OVERFLOW';
  }
  if (joined.includes('http2maxrequests') || joined.includes('pending')) {
    return 'PENDING_REQUEST_OVERFLOW';
  }
  if (joined.includes('eject') || joined.includes('outlier')) {
    return 'HOST_EJECTION';
  }
  if (joined.includes('deadline') || joined.includes('deadline_exceeded')) {
    return 'DEADLINE_EXCEEDED';
  }
  if (joined.includes('rate_limit') || joined.includes('shed')) {
    return 'RATE_LIMIT_SHEDDING';
  }
  if (joined.includes('canary')) return 'CANARY_FAILURE';
  if (joined.includes('pod') && joined.includes('isolat')) {
    return 'ISOLATED_POD_FAILURE';
  }
  if (joined.includes('upstream') && joined.includes('fail')) {
    return 'UPSTREAM_APPLICATION_FAILURE';
  }
  return null;
}

/**
 * @param {unknown} bundle
 */
function digestBundle(bundle) {
  return createHash('sha256')
    .update(JSON.stringify(bundle ?? {}))
    .digest('hex')
    .slice(0, 32);
}
