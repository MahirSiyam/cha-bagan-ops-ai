/**
 * Official CHA-BAGAN / Kolapata Pay service topology (seeded in ops.services).
 */

/** @typedef {{ id: string, name: string, onEdgePath: boolean, teamId: string }} ServiceNode */

/** @type {readonly ServiceNode[]} */
export const OFFICIAL_SERVICES = Object.freeze([
  { id: 'gateway-edge', name: 'Edge gateway', onEdgePath: true, teamId: 'TEAM-PLATFORM' },
  { id: 'payments-api', name: 'Payments API', onEdgePath: true, teamId: 'TEAM-PAYMENTS' },
  { id: 'ledger-service', name: 'Ledger core', onEdgePath: true, teamId: 'TEAM-LEDGER' },
  { id: 'kyc-service', name: 'Identity and KYC', onEdgePath: true, teamId: 'TEAM-RISK' },
  { id: 'fx-rates-service', name: 'FX rates', onEdgePath: true, teamId: 'TEAM-PLATFORM' },
  { id: 'fx-rates-cache', name: 'FX rates cache', onEdgePath: false, teamId: 'TEAM-PLATFORM' },
  { id: 'settlement-service', name: 'Settlement', onEdgePath: false, teamId: 'TEAM-SETTLEMENT' },
  { id: 'notification-service', name: 'Notifications', onEdgePath: false, teamId: 'TEAM-PLATFORM' },
]);

/** Edge path: gateway-edge → payments-api → (ledger | kyc | fx-rates). */
export const EDGE_PATH_EDGES = Object.freeze([
  Object.freeze({ callerId: 'gateway-edge', calleeId: 'payments-api' }),
  Object.freeze({ callerId: 'payments-api', calleeId: 'ledger-service' }),
  Object.freeze({ callerId: 'payments-api', calleeId: 'kyc-service' }),
  Object.freeze({ callerId: 'payments-api', calleeId: 'fx-rates-service' }),
]);

export const EDGE_SERVICE_IDS = Object.freeze(
  OFFICIAL_SERVICES.filter((s) => s.onEdgePath).map((s) => s.id),
);

/**
 * @param {string} serviceId
 * @returns {boolean}
 */
export function isEdgeService(serviceId) {
  return EDGE_SERVICE_IDS.includes(serviceId);
}

/**
 * @param {string} serviceId
 * @returns {ServiceNode | undefined}
 */
export function getOfficialService(serviceId) {
  return OFFICIAL_SERVICES.find((s) => s.id === serviceId);
}

/** Default multi-window burn tiers (seconds + threshold multipliers). */
export const DEFAULT_BURN_TIERS = Object.freeze([
  Object.freeze({ tier: 1, longSeconds: 3600, shortSeconds: 300, threshold: 14.4 }),
  Object.freeze({ tier: 2, longSeconds: 21600, shortSeconds: 1800, threshold: 6.0 }),
  Object.freeze({ tier: 3, longSeconds: 86400, shortSeconds: 7200, threshold: 3.0 }),
  Object.freeze({ tier: 4, longSeconds: 259200, shortSeconds: 21600, threshold: 1.0 }),
]);

export const DEFAULT_OBJECTIVE = 0.999;
export const DEFAULT_BUDGET_WINDOW_DAYS = 30;

/** @type {readonly string[]} */
export const DEFAULT_EXCLUSION_RULES = Object.freeze([
  'ACTIVE_CANARY',
  'MESH_LOCAL_REJECTION',
  'DUPLICATE_RETRY',
  'OFF_EDGE_PATH',
]);
