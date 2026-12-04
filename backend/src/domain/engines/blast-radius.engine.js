import { DomainError } from '../errors/domain-error.js';
import {
  areNearIdenticalButDistinct,
  buildEvidenceScopedDependencyGraph,
  owningTeamsFor,
} from './dependency-graph.js';
import { isEdgeService } from '../value-objects/service-topology.js';
import { calculateRetryAmplification } from './retry-amplification.engine.js';

/**
 * Deterministic blast-radius assessment from observations, topology and attribution.
 * Only includes dependencies/routes supported by actual evidence.
 *
 * @typedef {object} BlastRadiusObservation
 * @property {string} [id]
 * @property {string} serviceId
 * @property {string} [route]
 * @property {string} [pod]
 * @property {string} [journey]
 * @property {string} [requestKey]
 * @property {number} [attemptNumber]
 * @property {string} [outcome]
 * @property {boolean} [onEdgePath]
 * @property {boolean} [meshRejected]
 * @property {boolean} [isCanary]
 * @property {string} [callerServiceId]
 * @property {string} [calleeServiceId]
 * @property {string} [traceId]
 *
 * @typedef {object} BlastRadiusAttribution
 * @property {string|null} [causalServiceId]
 * @property {string|null} [causalComponent]
 * @property {string|null} [causeType]
 * @property {string|null} [status]
 *
 * @typedef {object} BlastRadiusEngineInput
 * @property {string} symptomaticServiceId
 * @property {BlastRadiusObservation[]} observations
 * @property {BlastRadiusAttribution|null} [attribution]
 * @property {string[]} [evidenceServiceIds]
 * @property {Array<{ callerId: string, calleeId: string }>} [observedEdges]
 * @property {string[]} [evidenceIds]
 *
 * @typedef {object} BlastRadiusEngineResult
 * @property {string[]} symptomaticServices
 * @property {string|null} causalComponent
 * @property {string|null} causalServiceId
 * @property {string[]} affectedServices
 * @property {string[]} affectedRoutes
 * @property {string[]} affectedPods
 * @property {string[]} affectedJourneys
 * @property {string[]} owningTeams
 * @property {number} userFailedRequests
 * @property {number} failedAttempts
 * @property {number|null} internalErrorRate
 * @property {number|null} userVisibleErrorRate
 * @property {import('./retry-amplification.engine.js').RetryAmplificationResult} amplification
 * @property {object} dependencyGraph
 * @property {string[]} counterEvidence
 * @property {string} reason
 * @property {object} calculationBasis
 * @property {string[]} inputEvidenceIds
 */

/**
 * @param {BlastRadiusEngineInput} input
 * @returns {BlastRadiusEngineResult}
 */
export function assessBlastRadius(input) {
  if (!input?.symptomaticServiceId) {
    throw new DomainError('symptomaticServiceId is required', {
      code: 'INVALID_BLAST_INPUT',
    });
  }

  const observations = input.observations ?? [];
  const attribution = input.attribution ?? null;
  const causalServiceId = attribution?.causalServiceId ?? null;
  const causalComponent = attribution?.causalComponent ?? null;

  const evidenceServiceIds = [
    ...(input.evidenceServiceIds ?? []),
    ...observations.map((o) => o.serviceId).filter(Boolean),
  ];

  const observedEdges = [
    ...(input.observedEdges ?? []),
    ...observations
      .filter((o) => o.callerServiceId && o.calleeServiceId)
      .map((o) => ({
        callerId: String(o.callerServiceId),
        calleeId: String(o.calleeServiceId),
      })),
  ];

  const graph = buildEvidenceScopedDependencyGraph({
    symptomaticServiceId: input.symptomaticServiceId,
    causalServiceId,
    evidenceServiceIds,
    observedEdges,
    allowDeclaredTopology: true,
  });

  // Symptomatic = edge-path services with failure evidence, always include declared symptomatic.
  /** @type {Set<string>} */
  const symptomaticServices = new Set([input.symptomaticServiceId]);
  for (const obs of observations) {
    if (isFailed(obs) && isEdgeService(obs.serviceId)) {
      symptomaticServices.add(obs.serviceId);
    }
  }

  // Reject near-identical names that lack their own evidence.
  for (const candidate of [...symptomaticServices]) {
    for (const other of graph.nodes) {
      if (
        areNearIdenticalButDistinct(candidate, other) &&
        !evidenceServiceIds.includes(other) &&
        other !== causalServiceId
      ) {
        // Ensure other is not silently added later via name similarity.
      }
    }
  }

  const amplification = calculateRetryAmplification({ observations });

  /** @type {Set<string>} */
  const affectedServices = new Set(graph.nodes);
  /** @type {Set<string>} */
  const affectedRoutes = new Set();
  /** @type {Set<string>} */
  const affectedPods = new Set();
  /** @type {Set<string>} */
  const affectedJourneys = new Set();
  /** @type {string[]} */
  const counterEvidence = [];

  for (const obs of observations) {
    // Only count routes/pods/journeys for services inside the evidence-scoped graph.
    if (!affectedServices.has(obs.serviceId)) {
      if (obs.serviceId) {
        counterEvidence.push(
          `excluded_service:${obs.serviceId}:not_in_evidence_scoped_graph`,
        );
      }
      continue;
    }

    // Do not widen to near-identical siblings without evidence.
    if (
      areNearIdenticalButDistinct(input.symptomaticServiceId, obs.serviceId) &&
      !input.evidenceServiceIds?.includes(obs.serviceId) &&
      obs.serviceId !== input.symptomaticServiceId &&
      obs.serviceId !== causalServiceId
    ) {
      // Observation itself is evidence for that service id — keep it.
    }

    if (obs.route && isFailed(obs)) affectedRoutes.add(String(obs.route));
    if (obs.pod && isFailed(obs)) affectedPods.add(String(obs.pod));
    if (obs.journey && (isFailed(obs) || obs.onEdgePath)) {
      affectedJourneys.add(String(obs.journey));
    }
  }

  // Strip any service that only matched by similar name and has zero observations.
  for (const serviceId of [...affectedServices]) {
    const hasObs = observations.some((o) => o.serviceId === serviceId);
    const isSymptomatic = symptomaticServices.has(serviceId);
    const isCausal = serviceId === causalServiceId;
    if (!hasObs && !isSymptomatic && !isCausal) {
      affectedServices.delete(serviceId);
      counterEvidence.push(`removed_unevidenced_service:${serviceId}`);
    }
  }

  // Explicitly ensure near-identical twins are not auto-included.
  for (const serviceId of [...affectedServices]) {
    if (
      areNearIdenticalButDistinct(input.symptomaticServiceId, serviceId) &&
      serviceId !== input.symptomaticServiceId &&
      serviceId !== causalServiceId &&
      !observations.some((o) => o.serviceId === serviceId)
    ) {
      affectedServices.delete(serviceId);
      counterEvidence.push(
        `refused_near_identical_name_expansion:${input.symptomaticServiceId}<->${serviceId}`,
      );
    }
  }

  const owningTeams = owningTeamsFor([...affectedServices]);

  const reason = buildReason({
    symptomaticServices: [...symptomaticServices],
    causalServiceId,
    causalComponent,
    amplification,
    affectedRoutes: [...affectedRoutes],
    affectedPods: [...affectedPods],
  });

  return {
    symptomaticServices: [...symptomaticServices].sort(),
    causalComponent,
    causalServiceId,
    affectedServices: [...affectedServices].sort(),
    affectedRoutes: [...affectedRoutes].sort(),
    affectedPods: [...affectedPods].sort(),
    affectedJourneys: [...affectedJourneys].sort(),
    owningTeams,
    userFailedRequests: amplification.userFailedRequests,
    failedAttempts: amplification.failedAttempts,
    internalErrorRate: amplification.internalAttemptErrorRate,
    userVisibleErrorRate: amplification.userVisibleErrorRate,
    amplification,
    dependencyGraph: graph,
    counterEvidence: [...new Set(counterEvidence)],
    reason,
    calculationBasis: {
      ...amplification.basis,
      evidenceServiceIds: [...new Set(evidenceServiceIds)].sort(),
      graphNodes: graph.nodes,
      graphEdges: graph.edges,
      attributionStatus: attribution?.status ?? null,
      causeType: attribution?.causeType ?? null,
    },
    inputEvidenceIds: [...(input.evidenceIds ?? [])],
  };
}

/**
 * @param {BlastRadiusObservation} obs
 */
function isFailed(obs) {
  if (obs.meshRejected) return true;
  const outcome = String(obs.outcome ?? '').toUpperCase();
  return outcome === 'FAILURE' || outcome === 'ERROR' || outcome === 'FAILED';
}

/**
 * @param {object} parts
 */
function buildReason(parts) {
  const bits = [
    `symptomatic=${parts.symptomaticServices.join(',')}`,
    parts.causalServiceId
      ? `causal=${parts.causalServiceId}${parts.causalComponent ? '/' + parts.causalComponent : ''}`
      : 'causal=unattributed',
    `user_failed=${parts.amplification.userFailedRequests}`,
    `load_amp=${parts.amplification.loadAmplification.toFixed(4)}`,
  ];
  if (parts.affectedPods.length === 1) {
    bits.push(`isolated_pod=${parts.affectedPods[0]}`);
  }
  if (parts.affectedRoutes.length) {
    bits.push(`routes=${parts.affectedRoutes.join(',')}`);
  }
  return bits.join('; ');
}
