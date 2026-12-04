import { EDGE_PATH_EDGES, getOfficialService } from '../value-objects/service-topology.js';

/**
 * Section 17-aligned mesh / topology semantics (no Section 17 file in-repo;
 * encoded from schema + investigation rules).
 */

/**
 * fx-rates-service (edge upstream) must never be confused with fx-rates-cache.
 * @param {string} serviceId
 * @returns {string}
 */
export function canonicalServiceIdentity(serviceId) {
  return String(serviceId ?? '').trim();
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function areConfusableFxServices(a, b) {
  const pair = new Set([canonicalServiceIdentity(a), canonicalServiceIdentity(b)]);
  return pair.has('fx-rates-service') && pair.has('fx-rates-cache');
}

/**
 * True when `upstream` is a declared callee of `caller` on the edge path.
 * @param {string} caller
 * @param {string} upstream
 */
export function isDeclaredUpstream(caller, upstream) {
  return EDGE_PATH_EDGES.some(
    (edge) => edge.callerId === caller && edge.calleeId === upstream,
  );
}

/**
 * Reporting service observing errors is not automatically the causal service.
 * @param {string} reportingService
 * @param {string} causalService
 */
export function isReporterVsUpstreamConfusion(reportingService, causalService) {
  if (reportingService === causalService) {
    return false;
  }
  // Caller reporting upstream failure is valid only if topology edge exists.
  return !isDeclaredUpstream(reportingService, causalService);
}

/**
 * @param {string} serviceId
 * @returns {boolean}
 */
export function isKnownService(serviceId) {
  return Boolean(getOfficialService(canonicalServiceIdentity(serviceId)));
}

/**
 * Mesh traffic events are traffic-control phenomena, not application bugs.
 * @param {string} mechanism
 * @returns {boolean}
 */
export function isMeshTrafficMechanism(mechanism) {
  return [
    'HOST_EJECTION',
    'RATE_LIMIT_SHEDDING',
    'CONNECTION_POOL_OVERFLOW',
    'PENDING_REQUEST_OVERFLOW',
  ].includes(mechanism);
}
