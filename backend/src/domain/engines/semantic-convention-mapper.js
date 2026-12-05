/**
 * Anti-Corruption Layer: map old + new OpenTelemetry semantic conventions
 * into a stable internal shape. Original attributes are preserved under `raw`.
 */

const ATTR_ALIASES = Object.freeze({
  'service.name': ['service.name', 'service', 'service_name'],
  'service.instance.id': ['service.instance.id', 'pod', 'host.name', 'instance'],
  'deployment.environment': ['deployment.environment', 'deployment.environment.name', 'env'],
  'http.response.status_code': ['http.response.status_code', 'http.status_code', 'status_code', 'status'],
  'http.request.method': ['http.request.method', 'http.method', 'method'],
  'url.path': ['url.path', 'http.target', 'http.route', 'route'],
  'http.response_flags': ['http.response_flags', 'response_flags', 'proxy.response_flags'],
  'trace_id': ['trace_id', 'traceId', 'trace.id'],
  'span_id': ['span_id', 'spanId', 'span.id'],
  'parent_span_id': ['parent_span_id', 'parentSpanId', 'parent.span.id'],
});

/**
 * @param {Record<string, unknown>|null|undefined} attrs
 * @param {string} canonical
 * @returns {unknown}
 */
export function pickAttribute(attrs, canonical) {
  if (!attrs || typeof attrs !== 'object') return undefined;
  const keys = ATTR_ALIASES[canonical] ?? [canonical];
  for (const key of keys) {
    if (attrs[key] != null && attrs[key] !== '') return attrs[key];
  }
  return undefined;
}

/**
 * @param {Record<string, unknown>|null|undefined} attrs
 */
export function mapResourceIdentity(attrs) {
  const serviceName = pickAttribute(attrs, 'service.name');
  const instanceId = pickAttribute(attrs, 'service.instance.id');
  const environment = pickAttribute(attrs, 'deployment.environment');
  return {
    serviceName: serviceName == null ? null : String(serviceName),
    instanceId: instanceId == null ? null : String(instanceId),
    environment: environment == null ? null : String(environment),
    ambiguous:
      Boolean(attrs?.service && attrs?.['service.name'] && String(attrs.service) !== String(attrs['service.name'])),
    raw: attrs ?? {},
  };
}

/**
 * @param {Record<string, unknown>|null|undefined} attrs
 */
export function mapHttpAttributes(attrs) {
  const status = pickAttribute(attrs, 'http.response.status_code');
  const method = pickAttribute(attrs, 'http.request.method');
  const path = pickAttribute(attrs, 'url.path');
  const flags = pickAttribute(attrs, 'http.response_flags');
  return {
    statusCode: status == null || status === '' ? null : Number(status),
    method: method == null ? null : String(method),
    path: path == null ? null : String(path),
    responseFlags: flags ?? null,
    raw: attrs ?? {},
  };
}

/**
 * @param {Record<string, unknown>|null|undefined} attrs
 */
export function mapTraceIds(attrs) {
  const traceId = pickAttribute(attrs, 'trace_id');
  const spanId = pickAttribute(attrs, 'span_id');
  const parentSpanId = pickAttribute(attrs, 'parent_span_id');
  return {
    traceId: traceId == null ? null : String(traceId),
    spanId: spanId == null ? null : String(spanId),
    parentSpanId: parentSpanId == null ? null : String(parentSpanId),
    raw: attrs ?? {},
  };
}
