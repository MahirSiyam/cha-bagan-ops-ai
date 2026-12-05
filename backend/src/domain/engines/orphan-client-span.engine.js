import { normalizeEvidenceLabels } from '../policies/evidence-label-normalization.policy.js';
import { isDeclaredUpstream } from '../policies/mesh-semantics.js';

/**
 * Orphan CLIENT span handling (R9).
 * Preserve CLIENT spans missing SERVER counterparts; never fabricate SERVER spans.
 *
 * @typedef {object} OrphanClientFinding
 * @property {string} evidenceId
 * @property {string} traceId
 * @property {string} spanId
 * @property {string} callerServiceId
 * @property {string|null} expectedDependency
 * @property {number|null} httpStatus
 * @property {string[]} supportingEvidenceIds
 * @property {string[]} possibleExplanations
 * @property {import('./evidence-correlation-strategies.engine.js').CorrelationGap} gap
 * @property {import('./evidence-correlation-strategies.engine.js').CorrelationEdge[]} edges
 */

/**
 * @param {import('./evidence-correlation.engine.js').EvidenceItem} item
 */
function spanMeta(item) {
  const labels = normalizeEvidenceLabels({
    ...(item.labels ?? {}),
    ...(item.payload ?? {}),
    serviceId: item.serviceId,
    trace_id: item.traceId,
    span_id: item.spanId,
  });
  const spans = Array.isArray(item.payload?.spans) ? item.payload.spans : [];
  return { labels, spans };
}

/**
 * @param {{
 *   evidence: import('./evidence-correlation.engine.js').EvidenceItem[],
 *   proxyLogEvidenceIds?: string[],
 *   overflowMetricEvidenceIds?: string[],
 *   responseFlagsSupportRejection?: boolean,
 * }} input
 * @returns {OrphanClientFinding[]}
 */
export function detectOrphanClientSpans(input) {
  const evidence = input.evidence ?? [];
  /** @type {OrphanClientFinding[]} */
  const findings = [];

  /** @type {Array<{ evidenceId: string, traceId: string, spanId: string, parentSpanId: string|null, kind: string, serviceId: string|null, httpStatus: number|null, peer: string|null }>} */
  const spans = [];

  for (const item of evidence) {
    const meta = spanMeta(item);
    if (meta.spans.length > 0) {
      for (const span of meta.spans) {
        const kind = String(span.kind ?? span.spanKind ?? '').toUpperCase();
        const spanId = String(span.spanId ?? span.span_id ?? '');
        if (!spanId) continue;
        spans.push({
          evidenceId: item.id,
          traceId: String(span.traceId ?? item.traceId ?? meta.labels.traceId ?? ''),
          spanId,
          parentSpanId: span.parentSpanId
            ? String(span.parentSpanId)
            : span.parent_span_id
              ? String(span.parent_span_id)
              : null,
          kind,
          serviceId: span.serviceId
            ? String(span.serviceId)
            : item.serviceId
              ? String(item.serviceId)
              : meta.labels.serviceId,
          httpStatus:
            span.httpStatus != null
              ? Number(span.httpStatus)
              : span.statusCode != null
                ? Number(span.statusCode)
                : meta.labels.httpStatus,
          peer:
            span.peerService != null
              ? String(span.peerService)
              : span['peer.service'] != null
                ? String(span['peer.service'])
                : meta.labels.upstreamCluster,
        });
      }
      continue;
    }

    const kind = String(meta.labels.spanKind ?? '').toUpperCase();
    if (!kind) continue;
    const spanId = item.spanId ?? meta.labels.spanId;
    if (!spanId) continue;
    spans.push({
      evidenceId: item.id,
      traceId: String(item.traceId ?? meta.labels.traceId ?? ''),
      spanId: String(spanId),
      parentSpanId: meta.labels.parentSpanId,
      kind,
      serviceId: item.serviceId ? String(item.serviceId) : meta.labels.serviceId,
      httpStatus: meta.labels.httpStatus,
      peer: meta.labels.upstreamCluster,
    });
  }

  const serverKeys = new Set(
    spans
      .filter((s) => s.kind === 'SERVER' || s.kind === 'SPAN_KIND_SERVER')
      .map((s) => `${s.traceId}|${s.serviceId ?? ''}`),
  );

  for (const client of spans) {
    if (client.kind !== 'CLIENT' && client.kind !== 'SPAN_KIND_CLIENT') continue;
    const expected =
      client.peer && client.serviceId && isDeclaredUpstream(client.serviceId, client.peer)
        ? client.peer
        : client.peer;

    const serverPresent = expected
      ? serverKeys.has(`${client.traceId}|${expected}`)
      : [...serverKeys].some((k) => k.startsWith(`${client.traceId}|`));

    if (serverPresent) continue;

    const supporting = [
      ...(input.proxyLogEvidenceIds ?? []),
      ...(input.overflowMetricEvidenceIds ?? []),
    ];

    const explanations = [
      'TRACE_SAMPLING_MAY_DROP_SERVER_SPAN',
      'PROPAGATION_FAILURE',
      'UPSTREAM_REJECTION_BEFORE_APPLICATION',
    ];

    const rejectionSupported =
      Boolean(input.responseFlagsSupportRejection) ||
      (input.overflowMetricEvidenceIds ?? []).length > 0;

    findings.push({
      evidenceId: client.evidenceId,
      traceId: client.traceId,
      spanId: client.spanId,
      callerServiceId: client.serviceId ?? 'unknown',
      expectedDependency: expected,
      httpStatus: client.httpStatus,
      supportingEvidenceIds: supporting,
      possibleExplanations: explanations,
      gap: {
        gapType: 'MISSING_SERVER_SPAN',
        affectedEvidenceIds: [client.evidenceId],
        expectedRelationship: 'PARENT_OF',
        reason: expected
          ? `CLIENT span ${client.spanId} from ${client.serviceId} expects SERVER span on ${expected}; none found`
          : `CLIENT span ${client.spanId} has no matching SERVER span`,
        attributionImpact: rejectionSupported ? 'DEGRADING' : 'NON_BLOCKING',
        details: {
          preserveClientSpan: true,
          neverFabricateServerSpan: true,
          httpStatus: client.httpStatus,
          expectedDependency: expected,
          rejectionSupportedBeforeApp: rejectionSupported,
          possibleExplanations: explanations,
        },
      },
      edges: [
        {
          relationshipType: 'MISSING_REFERENCE',
          sourceNodeId: `evidence:${client.evidenceId}`,
          targetNodeId: `service:${expected ?? 'unknown'}:SERVER`,
          correlationMethod: 'ORPHAN_CLIENT_SPAN',
          supportingEvidenceIds: [client.evidenceId, ...supporting],
          validationStatus: 'MISSING',
          causalClaim: false,
          details: {
            note: 'Missing SERVER span alone does not prove upstream rejection',
            rejectionSupportedBeforeApp: rejectionSupported,
          },
        },
        ...(rejectionSupported
          ? [
              {
                relationshipType: 'ASSOCIATED_WITH',
                sourceNodeId: `evidence:${client.evidenceId}`,
                targetNodeId: supporting[0]
                  ? `evidence:${supporting[0]}`
                  : `gap:MISSING_SERVER_SPAN`,
                correlationMethod: 'ORPHAN_CLIENT_SPAN',
                supportingEvidenceIds: [client.evidenceId, ...supporting],
                validationStatus: 'CANDIDATE',
                causalClaim: false,
                details: {
                  role: 'supporting_rejection_before_application',
                },
              },
            ]
          : []),
      ],
    });
  }

  return findings;
}
