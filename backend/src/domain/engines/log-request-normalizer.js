import { createHash } from 'node:crypto';
import {
  classifyHttpStatus,
  onEdgeFromTrafficSource,
  parseTelemetryBoolean,
} from './http-status-classification.js';
import { pickSafeFields } from './telemetry-redaction.js';

/**
 * Canonical structured request-log schema (docs/telemetry-architecture.md):
 *
 *   timestamp, service, route, status_code, latency_ms, error_message, error_category,
 *   trace_id, span_id, request_id, attempt, pod, version, canary, mesh_rejected,
 *   traffic_source (edge|internal) | on_edge_path, run_id, level
 *
 * Common aliases are accepted. Anything not on the allow-list is dropped before storage.
 */
export const LOG_FIELD_ALIASES = Object.freeze({
  service: ['service', 'service_id', 'service_name'],
  route: ['route', 'endpoint', 'path', 'http_route'],
  status: ['status_code', 'status', 'http_status', 'http_status_code'],
  latencyMs: ['latency_ms', 'duration_ms'],
  message: ['error_message', 'message', 'msg', 'error'],
  errorCategory: ['error_category', 'category'],
  traceId: ['trace_id', 'traceId', 'traceid'],
  spanId: ['span_id', 'spanId'],
  requestId: ['request_id', 'requestId', 'req_id'],
  attempt: ['attempt', 'attempt_number'],
  pod: ['pod', 'pod_name', 'k8s_pod_name'],
  version: ['version', 'deployment_version', 'deployment', 'release'],
  canary: ['canary', 'is_canary'],
  meshRejected: ['mesh_rejected', 'meshRejected'],
  trafficSource: ['traffic_source', 'trafficSource', 'source'],
  onEdgePath: ['on_edge_path', 'onEdgePath'],
  runId: ['run_id', 'runId', 'scenario_run_id'],
  timestamp: ['timestamp', 'ts', 'time'],
  level: ['level', 'severity'],
});

/** Evidence allow-list: nothing outside these canonical keys is ever stored. */
export const SAFE_LOG_FIELDS = Object.freeze([
  'service', 'route', 'status_code', 'latency_ms', 'error_message', 'error_category',
  'trace_id', 'span_id', 'request_id', 'attempt', 'pod', 'version', 'canary',
  'mesh_rejected', 'traffic_source', 'on_edge_path', 'run_id', 'level',
]);

const IDENTIFIER_KEYS = Object.freeze([
  'service', 'route', 'trace_id', 'span_id', 'request_id', 'pod', 'version', 'run_id',
]);

/**
 * @param {Record<string, unknown>} fields
 * @param {readonly string[]} names
 */
function pick(fields, names) {
  for (const name of names) {
    if (fields[name] !== undefined && fields[name] !== null && fields[name] !== '') {
      return fields[name];
    }
  }
  return undefined;
}

/**
 * Convert free-form parsed log fields to the canonical, redacted shape.
 * @param {Record<string, unknown>} fields
 * @returns {Record<string, unknown>}
 */
export function canonicalizeLogFields(fields) {
  const A = LOG_FIELD_ALIASES;
  /** @type {Record<string, unknown>} */
  const canonical = {
    service: pick(fields, A.service),
    route: pick(fields, A.route),
    status_code: pick(fields, A.status),
    latency_ms: pick(fields, A.latencyMs),
    error_message: pick(fields, A.message),
    error_category: pick(fields, A.errorCategory),
    trace_id: pick(fields, A.traceId),
    span_id: pick(fields, A.spanId),
    request_id: pick(fields, A.requestId),
    attempt: pick(fields, A.attempt),
    pod: pick(fields, A.pod),
    version: pick(fields, A.version),
    canary: pick(fields, A.canary),
    mesh_rejected: pick(fields, A.meshRejected),
    traffic_source: pick(fields, A.trafficSource),
    on_edge_path: pick(fields, A.onEdgePath),
    run_id: pick(fields, A.runId),
    level: pick(fields, A.level),
  };
  return pickSafeFields(canonical, SAFE_LOG_FIELDS, IDENTIFIER_KEYS);
}

/**
 * @typedef {object} LogRequestInput
 * @property {string} timestamp          ISO timestamp assigned by Loki
 * @property {string} [tsNs]             Loki nanosecond timestamp (stable per stream line)
 * @property {string} [message]
 * @property {Record<string, unknown>} fields  canonicalized + redacted fields
 * @property {Record<string, string>} [streamLabels]
 *
 * @typedef {{ ok: true, row: Record<string, unknown> }
 *   | { ok: false, reason: 'MISSING_FIELDS'|'FOREIGN_RUN'|'SERVICE_MISMATCH', missing?: string[] }} LogObservationResult
 */

/**
 * Convert one structured Loki log record into a request-observation row compatible with
 * normalizeRequestObservation (the existing ingestion contract).
 *
 * Never fabricates: the record is rejected (with a reason) when a field that decides
 * eligibility (status, route, canary, mesh rejection, traffic source) is not present.
 *
 * @param {LogRequestInput} entry
 * @param {{ runId: string, serviceId: string }} context
 * @returns {LogObservationResult}
 */
export function logEntryToObservation(entry, context) {
  const f = entry.fields ?? {};

  const service = String(f.service ?? entry.streamLabels?.service_name ?? entry.streamLabels?.service ?? '');
  if (service && service !== context.serviceId) {
    return { ok: false, reason: 'SERVICE_MISMATCH' };
  }
  if (f.run_id != null && String(f.run_id) !== context.runId) {
    // Scenario-run isolation: another run's telemetry never lands in this run.
    return { ok: false, reason: 'FOREIGN_RUN' };
  }

  const canary = parseTelemetryBoolean(f.canary);
  const meshRejected = parseTelemetryBoolean(f.mesh_rejected);
  const onEdgePath =
    parseTelemetryBoolean(f.on_edge_path) ?? onEdgeFromTrafficSource(f.traffic_source);
  const statusRaw = f.status_code;
  const status = statusRaw == null ? null : Number(statusRaw);

  /** @type {string[]} */
  const missing = [];
  if (!f.route) missing.push('route');
  if (status == null || !Number.isInteger(status) || status < 100 || status > 599) {
    missing.push('status_code');
  }
  if (canary == null) missing.push('canary');
  if (meshRejected == null) missing.push('mesh_rejected');
  if (onEdgePath == null) missing.push('traffic_source|on_edge_path');
  if (missing.length > 0) {
    return { ok: false, reason: 'MISSING_FIELDS', missing };
  }

  const classification = classifyHttpStatus(status, { meshRejected: Boolean(meshRejected) });
  const attempt = Number(f.attempt ?? 1);
  const requestId = f.request_id == null ? null : String(f.request_id);
  const attemptNumber = Number.isInteger(attempt) && attempt >= 1 ? attempt : 1;

  // Stable identity: the application's own request id when present, otherwise the Loki
  // timestamp + a digest of the (already redacted) record. Never a random value.
  const observationKey = requestId
    ? `loki:${context.serviceId}:${requestId}:${attemptNumber}`
    : `loki:${context.serviceId}:${entry.tsNs ?? entry.timestamp}:${digest(entry.message ?? JSON.stringify(f))}`;

  const parsedTs = f.timestamp ? Date.parse(String(f.timestamp)) : NaN;
  const observedAt = Number.isNaN(parsedTs) ? entry.timestamp : new Date(parsedTs).toISOString();

  return {
    ok: true,
    row: {
      observation_key: observationKey,
      request_key: requestId,
      observed_at: observedAt,
      service_id: context.serviceId,
      route: String(f.route),
      outcome: classification.outcome,
      status_code: status,
      attempt_number: attemptNumber,
      is_canary: canary,
      mesh_rejected: meshRejected,
      on_edge_path: onEdgePath,
      latency_ms: f.latency_ms == null ? null : Number(f.latency_ms),
      trace_id: f.trace_id == null ? null : String(f.trace_id),
      span_id: f.span_id == null ? null : String(f.span_id),
      raw: {
        source: 'loki',
        lokiTimestampNs: entry.tsNs ?? null,
        httpClass: classification.httpClass,
        clientError: classification.clientError,
        pod: f.pod ?? null,
        version: f.version ?? null,
        errorCategory: f.error_category ?? null,
        errorMessage: f.error_message ?? null,
        trafficSource: f.traffic_source ?? null,
      },
    },
  };
}

/** @param {string} text */
function digest(text) {
  return createHash('sha1').update(text).digest('hex').slice(0, 12);
}
