import {
  EDGE_PATH_EDGES,
  getOfficialService,
  OFFICIAL_SERVICES,
} from '../value-objects/service-topology.js';

/**
 * Deterministic dependency graph helpers for blast-radius scoping.
 * Only edges/services backed by evidence (or declared topology when evidence cites both ends)
 * are included — never widen by similar names, namespaces, or shared teams.
 */

/**
 * @typedef {{ callerId: string, calleeId: string }} DependencyEdge
 * @typedef {{
 *   nodes: string[],
 *   edges: DependencyEdge[],
 *   evidenceEdgeKeys: string[],
 * }} DependencyGraph
 */

/**
 * Build a graph limited to services and edges supported by actual evidence.
 *
 * @param {{
 *   symptomaticServiceId: string,
 *   causalServiceId?: string|null,
 *   evidenceServiceIds?: string[],
 *   observedEdges?: DependencyEdge[],
 *   allowDeclaredTopology?: boolean,
 * }} input
 * @returns {DependencyGraph}
 */
export function buildEvidenceScopedDependencyGraph(input) {
  const symptomatic = String(input.symptomaticServiceId ?? '').trim();
  const causal = input.causalServiceId
    ? String(input.causalServiceId).trim()
    : null;

  /** @type {Set<string>} */
  const evidenceServices = new Set(
    (input.evidenceServiceIds ?? [])
      .map((id) => String(id).trim())
      .filter(Boolean),
  );
  if (symptomatic) evidenceServices.add(symptomatic);
  if (causal) evidenceServices.add(causal);

  /** @type {Map<string, DependencyEdge>} */
  const edgeMap = new Map();
  /** @type {string[]} */
  const evidenceEdgeKeys = [];

  for (const edge of input.observedEdges ?? []) {
    const callerId = String(edge.callerId ?? '').trim();
    const calleeId = String(edge.calleeId ?? '').trim();
    if (!callerId || !calleeId) continue;
    if (!evidenceServices.has(callerId) || !evidenceServices.has(calleeId)) {
      // Both ends must appear in evidence; do not infer by name similarity.
      continue;
    }
    if (areNearIdenticalButDistinct(callerId, calleeId)) {
      // Still allow explicit observed edge between near-identical ids only if both evidenced.
    }
    const key = edgeKey(callerId, calleeId);
    edgeMap.set(key, { callerId, calleeId });
    evidenceEdgeKeys.push(key);
  }

  if (input.allowDeclaredTopology !== false) {
    for (const edge of EDGE_PATH_EDGES) {
      // Include declared edge only when BOTH endpoints are in the evidence-supported set.
      if (
        evidenceServices.has(edge.callerId) &&
        evidenceServices.has(edge.calleeId)
      ) {
        const key = edgeKey(edge.callerId, edge.calleeId);
        if (!edgeMap.has(key)) {
          edgeMap.set(key, { callerId: edge.callerId, calleeId: edge.calleeId });
        }
      }
    }
  }

  // Never expand to all services that share a team with the symptomatic service.
  const nodes = [...evidenceServices].filter((id) => Boolean(getOfficialService(id)));

  return {
    nodes: nodes.sort(),
    edges: [...edgeMap.values()],
    evidenceEdgeKeys: [...new Set(evidenceEdgeKeys)],
  };
}

/**
 * Services that share a team or have similar names must NOT be auto-included.
 * @param {string} a
 * @param {string} b
 */
export function areNearIdenticalButDistinct(a, b) {
  if (a === b) return false;
  // Classic confusable pair in this topology.
  if (
    (a === 'fx-rates-service' && b === 'fx-rates-cache') ||
    (a === 'fx-rates-cache' && b === 'fx-rates-service')
  ) {
    return true;
  }
  // Prefix / hyphen similarity (e.g. payments-api vs payments-api-canary label as id)
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (na === nb) return true;
  if (na.startsWith(nb) || nb.startsWith(na)) return true;
  return false;
}

/**
 * @param {string} serviceId
 * @returns {string|null}
 */
export function owningTeamFor(serviceId) {
  return getOfficialService(serviceId)?.teamId ?? null;
}

/**
 * @param {string[]} serviceIds
 * @returns {string[]}
 */
export function owningTeamsFor(serviceIds) {
  return [
    ...new Set(
      serviceIds.map(owningTeamFor).filter((t) => typeof t === 'string' && t.length > 0),
    ),
  ].sort();
}

/**
 * @returns {readonly import('./service-topology.js').ServiceNode[]}
 */
export function allKnownServices() {
  return OFFICIAL_SERVICES;
}

/**
 * @param {string} callerId
 * @param {string} calleeId
 */
function edgeKey(callerId, calleeId) {
  return `${callerId}->${calleeId}`;
}

/**
 * @param {string} id
 */
function normalizeName(id) {
  return String(id)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}
