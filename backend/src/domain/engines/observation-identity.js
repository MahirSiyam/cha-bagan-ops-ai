import { createHash } from 'node:crypto';

/**
 * Stable observation identities for idempotent ingestion (R7).
 * Different scenario runs stay isolated via runId in the storage key.
 */

/**
 * @param {string} algorithm
 * @param {string} material
 */
function digest(algorithm, material) {
  return createHash(algorithm).update(material).digest('hex');
}

/**
 * @param {{ runId: string, traceId: string, spanId: string, source?: string }} input
 */
export function identityForTraceSpan(input) {
  const source = input.source ?? 'TEMPO';
  return `trace:${source}:${input.runId}:${normalizeHex(input.traceId)}:${normalizeHex(input.spanId)}`;
}

/**
 * @param {{
 *   runId: string,
 *   source?: string,
 *   metricName: string,
 *   labels: Record<string, string|number|boolean|null|undefined>,
 *   sampleAt: string,
 * }} input
 */
export function identityForMetricSample(input) {
  const source = input.source ?? 'PROMETHEUS';
  const labels = canonicalizeLabels(input.labels);
  return `metric:${source}:${input.runId}:${input.metricName}:${labels}:${input.sampleAt}`;
}

/**
 * @param {{
 *   runId: string,
 *   source?: string,
 *   producerEventId?: string|null,
 *   fingerprintMaterial?: string|null,
 * }} input
 */
export function identityForLogEvent(input) {
  const source = input.source ?? 'LOKI';
  if (input.producerEventId) {
    return `log:${source}:${input.runId}:id:${input.producerEventId}`;
  }
  const fp = digest('sha256', String(input.fingerprintMaterial ?? ''));
  return `log:${source}:${input.runId}:fp:${fp}`;
}

/**
 * @param {{
 *   runId: string,
 *   serviceId: string,
 *   requestId?: string|null,
 *   attemptNumber?: number,
 *   observedAt?: string,
 *   route?: string,
 * }} input
 */
export function identityForRequestAttempt(input) {
  if (input.requestId) {
    const attempt = Number(input.attemptNumber ?? 1);
    return `req:${input.runId}:${input.serviceId}:${input.requestId}:${attempt}`;
  }
  const material = [
    input.serviceId,
    input.route ?? '',
    input.observedAt ?? '',
    String(input.attemptNumber ?? 1),
  ].join('|');
  return `req:${input.runId}:fp:${digest('sha256', material)}`;
}

/**
 * @param {Record<string, string|number|boolean|null|undefined>} labels
 */
export function canonicalizeLabels(labels) {
  const entries = Object.entries(labels ?? {})
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => [k, String(v)])
    .sort(([a], [b]) => a.localeCompare(b));
  return entries.map(([k, v]) => `${k}=${v}`).join(',');
}

/**
 * @param {string} value
 */
function normalizeHex(value) {
  return String(value).trim().toLowerCase().replace(/^0x/, '');
}

/**
 * Validate W3C trace-context identifiers without inventing replacements.
 * @param {string|null|undefined} traceId
 * @param {string|null|undefined} spanId
 * @param {string|null|undefined} parentSpanId
 */
export function assessTraceContext(traceId, spanId, parentSpanId) {
  const tid = traceId == null || traceId === '' ? null : normalizeHex(traceId);
  const sid = spanId == null || spanId === '' ? null : normalizeHex(spanId);
  const pid =
    parentSpanId == null || parentSpanId === '' ? null : normalizeHex(parentSpanId);

  const issues = [];
  if (!tid) issues.push('MISSING_TRACE_ID');
  else if (!/^[0-9a-f]{32}$/.test(tid) || /^0+$/.test(tid)) issues.push('INVALID_TRACE_ID');
  if (!sid) issues.push('MISSING_SPAN_ID');
  else if (!/^[0-9a-f]{16}$/.test(sid) || /^0+$/.test(sid)) issues.push('INVALID_SPAN_ID');
  if (pid != null && (!/^[0-9a-f]{16}$/.test(pid) || /^0+$/.test(pid))) {
    issues.push('INVALID_PARENT_SPAN_ID');
  }

  return {
    ok: issues.length === 0,
    issues,
    traceId: tid,
    spanId: sid,
    parentSpanId: pid,
    disconnected: Boolean(pid == null && tid && sid),
  };
}
