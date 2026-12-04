/**
 * HTTP status → SLO outcome classification (single source of truth for live telemetry).
 *
 * Policy (documented in docs/telemetry-architecture.md):
 *  - 5xx, 408 and 429 are service-side failures (they hurt the user and the SLO).
 *  - Other 4xx are client errors: the service behaved correctly, so they are good events.
 *  - 1xx/2xx/3xx are good events.
 *  - A missing / invalid status is UNKNOWN and is never counted as good or bad.
 *  - Mesh-local rejections keep the existing REJECTED outcome so that the existing
 *    MESH_LOCAL_REJECTION exclusion rule applies.
 *
 * @typedef {object} HttpClassification
 * @property {'SUCCESS'|'ERROR'|'REJECTED'|'UNKNOWN'} outcome
 * @property {'1xx'|'2xx'|'3xx'|'4xx'|'5xx'|'unknown'} httpClass
 * @property {boolean} serverFailure
 * @property {boolean} clientError
 */

/**
 * @param {unknown} status
 * @param {{ meshRejected?: boolean }} [flags]
 * @returns {HttpClassification}
 */
export function classifyHttpStatus(status, flags = {}) {
  const code = Number(status);
  if (status == null || status === '' || !Number.isInteger(code) || code < 100 || code > 599) {
    return { outcome: 'UNKNOWN', httpClass: 'unknown', serverFailure: false, clientError: false };
  }
  const httpClass = /** @type {HttpClassification['httpClass']} */ (
    `${Math.floor(code / 100)}xx`
  );
  if (flags.meshRejected && code >= 400) {
    return { outcome: 'REJECTED', httpClass, serverFailure: false, clientError: code < 500 };
  }
  if (code >= 500 || code === 408 || code === 429) {
    return { outcome: 'ERROR', httpClass, serverFailure: true, clientError: false };
  }
  if (code >= 400) {
    return { outcome: 'SUCCESS', httpClass, serverFailure: false, clientError: true };
  }
  return { outcome: 'SUCCESS', httpClass, serverFailure: false, clientError: false };
}

/**
 * Parse a telemetry boolean label/field. Returns null when absent or unrecognised so that
 * callers can tell "false" from "unknown" (unknown must never be assumed safe).
 * @param {unknown} value
 * @returns {boolean|null}
 */
export function parseTelemetryBoolean(value) {
  if (typeof value === 'boolean') return value;
  if (value == null) return null;
  const text = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'y'].includes(text)) return true;
  if (['false', '0', 'no', 'n'].includes(text)) return false;
  return null;
}

/**
 * Map a traffic-source label to the on-edge-path attribute.
 * 'edge' / 'external' / 'ingress' / 'public' → true ; 'internal' / 'mesh' / 'east-west' → false.
 * @param {unknown} source
 * @returns {boolean|null}
 */
export function onEdgeFromTrafficSource(source) {
  if (source == null) return null;
  const text = String(source).trim().toLowerCase();
  if (['edge', 'external', 'ingress', 'public', 'north-south'].includes(text)) return true;
  if (['internal', 'mesh', 'east-west', 'service', 'backend'].includes(text)) return false;
  return null;
}
