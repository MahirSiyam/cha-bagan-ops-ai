import {
  areConfusableFxServices,
  canonicalServiceIdentity,
  isKnownService,
} from './mesh-semantics.js';

/**
 * Normalize telemetry labels into canonical evidence fields (R9 ACL support).
 * Preserves original attributes; never fuzzy-matches services.
 */

/**
 * @param {Record<string, unknown>} attrs
 * @returns {Record<string, unknown>}
 */
export function normalizeEvidenceLabels(attrs = {}) {
  const src = { ...attrs };
  const pick = (...keys) => {
    for (const key of keys) {
      if (src[key] != null && String(src[key]).trim() !== '') {
        return String(src[key]).trim();
      }
    }
    return null;
  };

  const serviceRaw = pick(
    'service.name',
    'service_name',
    'service',
    'serviceId',
    'svc',
  );
  const serviceId = serviceRaw ? canonicalServiceIdentity(serviceRaw) : null;

  return {
    serviceId,
    serviceInstanceId: pick(
      'service.instance.id',
      'service_instance_id',
      'instance',
      'pod',
    ),
    traceId: pick('trace_id', 'traceId', 'trace.id'),
    spanId: pick('span_id', 'spanId', 'span.id'),
    parentSpanId: pick('parent_span_id', 'parentSpanId', 'parent.span.id'),
    requestId: pick('x-request-id', 'request_id', 'requestId', 'x_request_id'),
    route: pick('http.route', 'route', 'http_route', 'url.path'),
    httpStatus: (() => {
      const raw = pick(
        'http.status_code',
        'http_status',
        'status_code',
        'statusCode',
        'http.response.status_code',
      );
      if (raw == null) return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    })(),
    spanKind: pick('span.kind', 'span_kind', 'kind')?.toUpperCase() ?? null,
    reporter: pick('reporter', 'observer', 'source'),
    responseFlags: pick('response_flags', 'responseFlags', 'flags'),
    upstreamCluster: pick(
      'upstream_cluster',
      'upstream.cluster',
      'peer.service',
      'net.peer.name',
    ),
    deploymentId: pick('deployment.id', 'deployment', 'version', 'deployment_id'),
    merchantId: pick('merchant.id', 'merchant_id', 'merchantId'),
    originals: src,
  };
}

/**
 * Resolve service identity strictly against the directory — no fuzzy match.
 * @param {string|null|undefined} candidate
 * @param {Set<string>|string[]} knownServiceIds
 * @returns {{
 *   serviceId: string|null,
 *   status: 'RESOLVED'|'UNKNOWN'|'AMBIGUOUS',
 *   gapType?: string,
 *   reason?: string,
 * }}
 */
export function resolveServiceIdentity(candidate, knownServiceIds) {
  if (candidate == null || String(candidate).trim() === '') {
    return {
      serviceId: null,
      status: 'UNKNOWN',
      gapType: 'UNKNOWN_SERVICE',
      reason: 'Empty service identity',
    };
  }

  const id = canonicalServiceIdentity(candidate);
  const known = knownServiceIds instanceof Set
    ? knownServiceIds
    : new Set(knownServiceIds);

  if (known.has(id) || isKnownService(id)) {
    return { serviceId: id, status: 'RESOLVED' };
  }

  // Detect ambiguous / confusable cases (fx-rates-service vs fx-rates-cache).
  const confusable = [...known].filter((k) => areConfusableFxServices(id, k));
  if (confusable.length > 0 || /fx[-_]?rates/i.test(id)) {
    return {
      serviceId: null,
      status: 'AMBIGUOUS',
      gapType: 'AMBIGUOUS_SERVICE_IDENTITY',
      reason: `Ambiguous service identity "${id}" — refuse automatic mapping to fx-rates-service/fx-rates-cache`,
    };
  }

  return {
    serviceId: null,
    status: 'UNKNOWN',
    gapType: 'UNKNOWN_SERVICE',
    reason: `Unknown service identity "${id}" — no directory mapping`,
  };
}
