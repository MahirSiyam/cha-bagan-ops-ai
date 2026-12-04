/** @typedef {'USER_ERROR'|'INTERNAL_SYSTEM_ERROR'|'MESH_TRAFFIC_EVENT'|'UNKNOWN'} ErrorCategory */

/** @type {readonly ErrorCategory[]} */
export const ERROR_CATEGORIES = Object.freeze([
  'USER_ERROR',
  'INTERNAL_SYSTEM_ERROR',
  'MESH_TRAFFIC_EVENT',
  'UNKNOWN',
]);

/**
 * @param {string} value
 * @returns {value is ErrorCategory}
 */
export function isErrorCategory(value) {
  return ERROR_CATEGORIES.includes(/** @type {ErrorCategory} */ (value));
}

/** Known causal mechanisms (Section 17 mesh / pool semantics). */
export const CAUSAL_MECHANISMS = Object.freeze([
  'CONNECTION_POOL_OVERFLOW',
  'PENDING_REQUEST_OVERFLOW',
  'HOST_EJECTION',
  'DEADLINE_EXCEEDED',
  'UPSTREAM_APPLICATION_FAILURE',
  'RATE_LIMIT_SHEDDING',
  'CANARY_FAILURE',
  'ISOLATED_POD_FAILURE',
  'CONFIGURATION_REGRESSION',
  'USER_INPUT_VALIDATION',
  'UNKNOWN',
]);
