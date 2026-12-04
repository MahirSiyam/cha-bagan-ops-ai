import { DomainError } from '../errors/domain-error.js';
import { fromWindowOffset, toUtcIso } from '../value-objects/time.js';

const OUTCOMES = new Set(['SUCCESS', 'ERROR', 'REJECTED', 'CANCELLED', 'UNKNOWN']);

/**
 * @typedef {object} NormalizedRequestObservation
 * @property {string} observationKey
 * @property {string|null} requestKey
 * @property {string} observedAt
 * @property {string} serviceId
 * @property {string} route
 * @property {string} outcome
 * @property {number|null} statusCode
 * @property {number} attemptNumber
 * @property {boolean} isCanary
 * @property {boolean} meshRejected
 * @property {boolean} onEdgePath
 * @property {number|null} latencyMs
 * @property {string|null} traceId
 * @property {string|null} spanId
 * @property {Record<string, unknown>} raw
 * @property {Record<string, unknown>} [metricLabels]
 * @property {string} [logMessage]
 * @property {unknown} [responseFlags]
 * @property {string} [configRevision]
 * @property {string} [commitSha]
 * @property {string} [commitAuthor]
 * @property {string} [commitMessage]
 * @property {string} [gitOpsOwner]
 * @property {Record<string, unknown>} [controllerState]
 */

/**
 * @param {unknown} value
 * @param {string} field
 */
function requireString(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(`Malformed record: missing ${field}`, {
      code: 'MALFORMED_TELEMETRY',
    });
  }
  return value.trim();
}

/**
 * @param {Record<string, unknown>} row
 * @param {{ knownServiceIds?: Set<string>|null }} [options]
 * @returns {NormalizedRequestObservation}
 */
export function normalizeRequestObservation(row, options = {}) {
  if (!row || typeof row !== 'object') {
    throw new DomainError('Malformed record: expected object', {
      code: 'MALFORMED_TELEMETRY',
    });
  }

  const serviceId = requireString(row.service_id ?? row.serviceId, 'service_id');
  if (options.knownServiceIds && !options.knownServiceIds.has(serviceId)) {
    throw new DomainError(`Unknown service identity: ${serviceId}`, {
      code: 'UNKNOWN_SERVICE',
    });
  }

  const outcome = String(row.outcome ?? 'UNKNOWN').toUpperCase();
  if (!OUTCOMES.has(outcome)) {
    throw new DomainError(`Malformed record: invalid outcome ${outcome}`, {
      code: 'MALFORMED_TELEMETRY',
    });
  }

  const attemptNumber = Number(row.attempt_number ?? row.attemptNumber ?? 1);
  if (!Number.isInteger(attemptNumber) || attemptNumber < 1) {
    throw new DomainError('Malformed record: attempt_number must be >= 1', {
      code: 'MALFORMED_TELEMETRY',
    });
  }

  const statusRaw = row.status_code ?? row.statusCode;
  const statusCode =
    statusRaw == null || statusRaw === ''
      ? null
      : Number(statusRaw);
  if (
    statusCode != null &&
    (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599)
  ) {
    throw new DomainError('Malformed record: invalid status_code', {
      code: 'MALFORMED_TELEMETRY',
    });
  }

  const latencyRaw = row.latency_ms ?? row.latencyMs;
  const latencyMs =
    latencyRaw == null || latencyRaw === '' ? null : Number(latencyRaw);
  if (latencyMs != null && (!Number.isFinite(latencyMs) || latencyMs < 0)) {
    throw new DomainError('Malformed record: invalid latency_ms', {
      code: 'MALFORMED_TELEMETRY',
    });
  }

  return {
    observationKey: requireString(
      row.observation_key ?? row.observationKey,
      'observation_key',
    ),
    requestKey:
      row.request_key == null && row.requestKey == null
        ? null
        : String(row.request_key ?? row.requestKey),
    observedAt: toUtcIso(/** @type {string|Date} */ (row.observed_at ?? row.observedAt)),
    serviceId,
    route: requireString(row.route, 'route'),
    outcome,
    statusCode,
    attemptNumber,
    isCanary: Boolean(row.is_canary ?? row.isCanary ?? false),
    meshRejected: Boolean(row.mesh_rejected ?? row.meshRejected ?? false),
    onEdgePath: Boolean(row.on_edge_path ?? row.onEdgePath ?? true),
    latencyMs,
    traceId:
      row.trace_id == null && row.traceId == null
        ? null
        : String(row.trace_id ?? row.traceId),
    spanId:
      row.span_id == null && row.spanId == null
        ? null
        : String(row.span_id ?? row.spanId),
    raw: /** @type {Record<string, unknown>} */ (row.raw ?? row),
    metricLabels:
      row.metric_labels && typeof row.metric_labels === 'object'
        ? /** @type {Record<string, unknown>} */ (row.metric_labels)
        : undefined,
    logMessage:
      row.log_message == null && row.logMessage == null
        ? undefined
        : String(row.log_message ?? row.logMessage),
    responseFlags: row.response_flags ?? row.responseFlags,
    configRevision:
      row.config_revision == null && row.configRevision == null
        ? undefined
        : String(row.config_revision ?? row.configRevision),
    commitSha:
      row.commit_sha == null && row.commitSha == null
        ? undefined
        : String(row.commit_sha ?? row.commitSha),
    commitAuthor:
      row.commit_author == null && row.commitAuthor == null
        ? undefined
        : String(row.commit_author ?? row.commitAuthor),
    commitMessage:
      row.commit_message == null && row.commitMessage == null
        ? undefined
        : String(row.commit_message ?? row.commitMessage),
    gitOpsOwner:
      row.gitops_owner == null && row.gitOpsOwner == null
        ? undefined
        : String(row.gitops_owner ?? row.gitOpsOwner),
    controllerState:
      row.controller_state && typeof row.controller_state === 'object'
        ? /** @type {Record<string, unknown>} */ (row.controller_state)
        : undefined,
  };
}

/**
 * Map compact fixture columns+rows into objects, applying window offsets.
 * @param {{ columns: string[], rows: unknown[][], windowStart: string }} compact
 * @returns {Record<string, unknown>[]}
 */
export function expandCompactRows(compact) {
  if (!Array.isArray(compact.columns) || !Array.isArray(compact.rows)) {
    throw new DomainError('Malformed fixture: columns/rows required', {
      code: 'MALFORMED_FIXTURE',
    });
  }

  return compact.rows.map((row, index) => {
    if (!Array.isArray(row)) {
      throw new DomainError(`Malformed fixture row at index ${index}`, {
        code: 'MALFORMED_FIXTURE',
      });
    }
    /** @type {Record<string, unknown>} */
    const object = {};
    compact.columns.forEach((column, i) => {
      object[column] = row[i];
    });

    if (object.offset_ms != null || object.offsetMs != null) {
      const offset = Number(object.offset_ms ?? object.offsetMs);
      object.observed_at = fromWindowOffset(compact.windowStart, offset);
    } else if (object.observed_at || object.observedAt) {
      object.observed_at = toUtcIso(
        /** @type {string|Date} */ (object.observed_at ?? object.observedAt),
      );
    } else {
      throw new DomainError(
        `Malformed fixture row ${index}: offset_ms or observed_at required`,
        { code: 'MALFORMED_FIXTURE' },
      );
    }

    return object;
  });
}

/**
 * Normalize Prometheus-like samples into evidence payloads.
 * @param {{ metricName: string, samples: Array<{ timestamp: string, value: number, labels?: Record<string, string> }> }} input
 */
export function normalizeMetricEvidence(input) {
  return {
    kind: 'METRIC',
    metricName: input.metricName,
    samples: input.samples.map((sample) => ({
      timestamp: toUtcIso(sample.timestamp),
      value: Number(sample.value),
      labels: sample.labels ?? {},
    })),
  };
}

/**
 * @param {{ entries: Array<{ timestamp: string, level: string, message: string, fields?: Record<string, unknown> }> }} input
 */
export function normalizeLogEvidence(input) {
  return {
    kind: 'LOG',
    entries: input.entries.map((entry) => ({
      timestamp: toUtcIso(entry.timestamp),
      level: String(entry.level ?? 'info'),
      message: String(entry.message ?? ''),
      responseFlags: entry.fields?.response_flags ?? entry.fields?.responseFlags,
      fields: entry.fields ?? {},
    })),
  };
}

/**
 * @param {{ traceId?: string, spans: Array<Record<string, unknown>> }} input
 */
export function normalizeTraceEvidence(input) {
  return {
    kind: 'TRACE',
    traceId: input.traceId ?? null,
    spans: input.spans.map((span) => ({
      spanId: String(span.spanId ?? span.span_id ?? ''),
      parentSpanId: span.parentSpanId ?? span.parent_span_id ?? null,
      name: String(span.name ?? ''),
      service: String(span.service ?? ''),
      startTime: toUtcIso(/** @type {string} */ (span.startTime ?? span.start_time)),
      durationMs: Number(span.durationMs ?? span.duration_ms ?? 0),
      status: span.status == null ? null : String(span.status),
    })),
  };
}
