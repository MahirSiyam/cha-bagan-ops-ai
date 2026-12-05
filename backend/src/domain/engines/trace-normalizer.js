import { DomainError } from '../errors/domain-error.js';
import {
  assessTraceContext,
  identityForTraceSpan,
} from './observation-identity.js';
import {
  mapHttpAttributes,
  mapResourceIdentity,
  mapTraceIds,
} from './semantic-convention-mapper.js';
import { assessBrokenTraceparent } from './telemetry-quality-policy.js';

/**
 * Normalize a single span into the internal evidence contract.
 * Never fabricates parent/child links when context is broken.
 *
 * @param {Record<string, unknown>} span
 * @param {{ runId: string, knownServiceIds?: Set<string>|null, source?: string }} options
 */
export function normalizeTraceSpan(span, options) {
  if (!span || typeof span !== 'object') {
    throw new DomainError('Malformed span', { code: 'MALFORMED_TELEMETRY' });
  }

  const attrs = /** @type {Record<string, unknown>} */ (
    span.attributes ?? span.tags ?? {}
  );
  const ids = mapTraceIds({
    ...attrs,
    trace_id: span.traceId ?? span.traceID ?? attrs.trace_id,
    span_id: span.spanId ?? span.spanID ?? attrs.span_id,
    parent_span_id: span.parentSpanId ?? span.parentSpanID ?? attrs.parent_span_id,
  });
  const context = assessTraceContext(ids.traceId, ids.spanId, ids.parentSpanId);
  const quality = assessBrokenTraceparent({
    issues: context.issues,
    disconnected: context.disconnected,
  });

  if (!context.ok || !context.traceId || !context.spanId) {
    const err = new DomainError('Malformed span: invalid trace context', {
      code: 'BROKEN_TRACEPARENT',
    });
    /** @type {any} */ (err).quality = quality;
    /** @type {any} */ (err).raw = span;
    throw err;
  }

  const resource = mapResourceIdentity(
    /** @type {Record<string, unknown>} */ (span.resource ?? attrs),
  );
  const http = mapHttpAttributes(attrs);
  const serviceId =
    resource.serviceName ??
    (typeof span.service === 'string' ? span.service : null);

  if (serviceId && options.knownServiceIds && !options.knownServiceIds.has(serviceId)) {
    throw new DomainError(`Unknown service identity: ${serviceId}`, {
      code: 'UNKNOWN_SERVICE',
    });
  }

  const start = span.startTimeUnixNano ?? span.startTime ?? span.startedAt;
  const end = span.endTimeUnixNano ?? span.endTime ?? span.endedAt;
  let durationMs = span.durationMs == null ? null : Number(span.durationMs);
  if (durationMs == null && start != null && end != null) {
    const s = Number(start);
    const e = Number(end);
    if (Number.isFinite(s) && Number.isFinite(e) && e >= s) {
      durationMs = e > 1e12 ? (e - s) / 1e6 : (e - s);
    }
  }

  const observationKey = identityForTraceSpan({
    runId: options.runId,
    traceId: context.traceId,
    spanId: context.spanId,
    source: options.source ?? 'TEMPO',
  });

  return {
    observationKey,
    traceId: context.traceId,
    spanId: context.spanId,
    // Preserve null parent — never invent a link.
    parentSpanId: context.parentSpanId,
    kind: String(span.kind ?? span.spanKind ?? 'INTERNAL').toUpperCase(),
    serviceId,
    name: span.name == null ? null : String(span.name),
    statusCode: http.statusCode,
    durationMs,
    http,
    resource,
    qualityFindings: quality ? [quality] : [],
    raw: span,
  };
}

/**
 * @param {{ spans: Array<Record<string, unknown>>, expectedSpanCount?: number|null }} bundle
 * @param {{ runId: string, knownServiceIds?: Set<string>|null }} options
 */
export function normalizeTraceBundle(bundle, options) {
  /** @type {ReturnType<typeof normalizeTraceSpan>[]} */
  const spans = [];
  /** @type {Array<{ code: string, raw: unknown, message: string }>} */
  const rejected = [];

  for (const span of bundle.spans ?? []) {
    try {
      spans.push(normalizeTraceSpan(span, options));
    } catch (error) {
      rejected.push({
        code: error instanceof DomainError ? error.code : 'MALFORMED_TELEMETRY',
        raw: span,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    spans,
    rejected,
    observedSpanCount: spans.length,
    expectedSpanCount: bundle.expectedSpanCount ?? null,
  };
}
