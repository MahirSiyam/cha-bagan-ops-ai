import { normalizeEvidenceLabels } from '../policies/evidence-label-normalization.policy.js';
import { isDeclaredUpstream } from '../policies/mesh-semantics.js';

/**
 * Composable correlation strategies (R9). Pure — no I/O.
 * Causal claims are never derived from temporal proximity alone.
 *
 * @typedef {object} CorrelationEdge
 * @property {string} relationshipType
 * @property {string} sourceNodeId
 * @property {string} targetNodeId
 * @property {string} correlationMethod
 * @property {string[]} supportingEvidenceIds
 * @property {'VERIFIED'|'CANDIDATE'|'REJECTED'|'MISSING'} validationStatus
 * @property {boolean} causalClaim
 * @property {Record<string, unknown>} [details]
 *
 * @typedef {object} CorrelationGap
 * @property {string} gapType
 * @property {string[]} affectedEvidenceIds
 * @property {string} [expectedRelationship]
 * @property {string} reason
 * @property {'BLOCKING'|'DEGRADING'|'NON_BLOCKING'|'INFORMATIONAL'} attributionImpact
 * @property {Record<string, unknown>} [details]
 */

/**
 * @param {import('./evidence-correlation.engine.js').EvidenceItem} item
 */
function labelsOf(item) {
  return normalizeEvidenceLabels({
    ...(item.labels ?? {}),
    ...(item.payload ?? {}),
    ...(item.queryLocator ?? {}),
    serviceId: item.serviceId,
    trace_id: item.traceId,
    span_id: item.spanId,
    request_id: item.requestKey,
  });
}

/**
 * Strategy 1 — Trace ID correlation.
 * @param {import('./evidence-correlation.engine.js').EvidenceItem[]} evidence
 * @returns {{ edges: CorrelationEdge[], gaps: CorrelationGap[] }}
 */
export function correlateByTraceId(evidence) {
  /** @type {CorrelationEdge[]} */
  const edges = [];
  /** @type {CorrelationGap[]} */
  const gaps = [];
  /** @type {Map<string, import('./evidence-correlation.engine.js').EvidenceItem[]>} */
  const byTrace = new Map();

  for (const item of evidence) {
    const tid = item.traceId ?? labelsOf(item).traceId;
    if (!tid) continue;
    const list = byTrace.get(tid) ?? [];
    list.push(item);
    byTrace.set(tid, list);
  }

  for (const [traceId, items] of byTrace) {
    if (items.length < 2) continue;
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        edges.push({
          relationshipType: 'SAME_TRACE',
          sourceNodeId: `evidence:${items[i].id}`,
          targetNodeId: `evidence:${items[j].id}`,
          correlationMethod: 'TRACE_ID',
          supportingEvidenceIds: [items[i].id, items[j].id],
          validationStatus: 'VERIFIED',
          causalClaim: false,
          details: { traceId },
        });
      }
    }

    // Parent/child span relationships within the trace.
    /** @type {Map<string, import('./evidence-correlation.engine.js').EvidenceItem>} */
    const bySpan = new Map();
    for (const item of items) {
      const labels = labelsOf(item);
      const spanId = item.spanId ?? labels.spanId;
      if (spanId) bySpan.set(spanId, item);
    }
    for (const item of items) {
      const labels = labelsOf(item);
      const spanId = item.spanId ?? labels.spanId;
      const parentId = labels.parentSpanId;
      if (!spanId || !parentId) continue;
      const parent = bySpan.get(parentId);
      if (parent) {
        edges.push({
          relationshipType: 'PARENT_OF',
          sourceNodeId: `evidence:${parent.id}`,
          targetNodeId: `evidence:${item.id}`,
          correlationMethod: 'TRACE_ID',
          supportingEvidenceIds: [parent.id, item.id],
          validationStatus: 'VERIFIED',
          causalClaim: false,
          details: { traceId, parentSpanId: parentId, spanId },
        });
      } else {
        gaps.push({
          gapType: 'MISSING_PARENT_SPAN',
          affectedEvidenceIds: [item.id],
          expectedRelationship: 'PARENT_OF',
          reason: `Span ${spanId} references missing parent ${parentId} in trace ${traceId}`,
          attributionImpact: 'DEGRADING',
          details: { traceId, spanId, parentSpanId: parentId },
        });
        edges.push({
          relationshipType: 'MISSING_REFERENCE',
          sourceNodeId: `evidence:${item.id}`,
          targetNodeId: `span:${parentId}`,
          correlationMethod: 'TRACE_ID',
          supportingEvidenceIds: [item.id],
          validationStatus: 'MISSING',
          causalClaim: false,
          details: { traceId, parentSpanId: parentId },
        });
      }
    }
  }

  return { edges, gaps };
}

/**
 * Strategy 2 — Request ID correlation (x-request-id). Retries stay distinct via attempt.
 * @param {import('./evidence-correlation.engine.js').EvidenceItem[]} evidence
 * @param {Array<Record<string, unknown>>} [observations]
 */
export function correlateByRequestId(evidence, observations = [], opts = {}) {
  const maxEdges = opts.maxEdges ?? 150;
  const maxObs = opts.maxObservations ?? 400;
  /** @type {CorrelationEdge[]} */
  const edges = [];
  /** @type {CorrelationGap[]} */
  const gaps = [];
  /** @type {Map<string, string[]>} */
  const byRequest = new Map();

  for (const item of evidence) {
    const rid = item.requestKey ?? labelsOf(item).requestId;
    if (!rid) continue;
    const list = byRequest.get(rid) ?? [];
    list.push(item.id);
    byRequest.set(rid, list);
  }

  for (const obs of observations.slice(0, maxObs)) {
    const rid = obs.requestKey != null ? String(obs.requestKey) : null;
    if (!rid) continue;
    const list = byRequest.get(rid) ?? [];
    if (obs.id) list.push(String(obs.id));
    byRequest.set(rid, list);
  }

  for (const [requestId, ids] of byRequest) {
    if (edges.length >= maxEdges) break;
    const unique = [...new Set(ids)].slice(0, 12);
    if (unique.length < 2) {
      continue;
    }
    for (let i = 0; i < unique.length; i += 1) {
      if (edges.length >= maxEdges) break;
      for (let j = i + 1; j < unique.length; j += 1) {
        if (edges.length >= maxEdges) break;
        edges.push({
          relationshipType: 'SAME_REQUEST',
          sourceNodeId: `evidence:${unique[i]}`,
          targetNodeId: `evidence:${unique[j]}`,
          correlationMethod: 'REQUEST_ID',
          supportingEvidenceIds: [unique[i], unique[j]].filter((id) =>
            evidence.some((e) => e.id === id),
          ),
          validationStatus: 'VERIFIED',
          causalClaim: false,
          details: { requestId },
        });
      }
    }
  }

  // Summarize metrics lacking request id — one gap, not one per sample.
  const metricsMissingRequestId = evidence.filter((item) => {
    if (String(item.kind).toUpperCase() !== 'METRIC') return false;
    const labels = labelsOf(item);
    const exemplarTrace = extractExemplarTraceId(item);
    return !item.requestKey && !labels.requestId && !exemplarTrace;
  });
  if (metricsMissingRequestId.length > 0) {
    gaps.push({
      gapType: 'MISSING_REQUEST_ID',
      affectedEvidenceIds: metricsMissingRequestId.map((item) => item.id).slice(0, 12),
      reason: `${metricsMissingRequestId.length} metric sample(s) lack request id; request-level join unavailable`,
      attributionImpact: 'INFORMATIONAL',
      details: { count: metricsMissingRequestId.length },
    });
  }

  return { edges, gaps };
}

/**
 * @param {import('./evidence-correlation.engine.js').EvidenceItem} item
 * @returns {string|null}
 */
export function extractExemplarTraceId(item) {
  const payload = item.payload ?? {};
  const samples = Array.isArray(payload.samples) ? payload.samples : [];
  for (const sample of samples) {
    const ex = sample?.exemplar ?? sample?.exemplars?.[0];
    const tid =
      ex?.traceId ??
      ex?.trace_id ??
      ex?.spanContext?.traceId ??
      sample?.traceId ??
      null;
    if (tid) return String(tid);
  }
  const direct =
    payload.exemplarTraceId ??
    payload.exemplar?.traceId ??
    payload.exemplar?.trace_id ??
    null;
  return direct ? String(direct) : null;
}

/**
 * Strategy 3 — Exemplar correlation. Never invent a trace id.
 * @param {import('./evidence-correlation.engine.js').EvidenceItem[]} evidence
 */
export function correlateByExemplar(evidence) {
  /** @type {CorrelationEdge[]} */
  const edges = [];
  /** @type {CorrelationGap[]} */
  const gaps = [];

  const tracesById = new Map();
  for (const item of evidence) {
    const tid = item.traceId ?? labelsOf(item).traceId;
    if (tid) tracesById.set(tid, item);
  }

  for (const item of evidence) {
    if (String(item.kind).toUpperCase() !== 'METRIC') continue;
    const exemplarTraceId = extractExemplarTraceId(item);
    if (!exemplarTraceId) {
      gaps.push({
        gapType: 'MISSING_EXEMPLAR',
        affectedEvidenceIds: [item.id],
        reason: 'Metric has no exemplar; refusing to invent a trace id',
        attributionImpact: 'NON_BLOCKING',
      });
      continue;
    }
    const target = tracesById.get(exemplarTraceId);
    if (target) {
      edges.push({
        relationshipType: 'EXEMPLAR_REFERENCES',
        sourceNodeId: `evidence:${item.id}`,
        targetNodeId: `evidence:${target.id}`,
        correlationMethod: 'EXEMPLAR',
        supportingEvidenceIds: [item.id, target.id],
        validationStatus: 'VERIFIED',
        causalClaim: false,
        details: { exemplarTraceId },
      });
    } else {
      gaps.push({
        gapType: 'MISSING_TRACE',
        affectedEvidenceIds: [item.id],
        expectedRelationship: 'EXEMPLAR_REFERENCES',
        reason: `Exemplar references trace ${exemplarTraceId} which is not in the evidence set`,
        attributionImpact: 'DEGRADING',
        details: { exemplarTraceId },
      });
      edges.push({
        relationshipType: 'MISSING_REFERENCE',
        sourceNodeId: `evidence:${item.id}`,
        targetNodeId: `trace:${exemplarTraceId}`,
        correlationMethod: 'EXEMPLAR',
        supportingEvidenceIds: [item.id],
        validationStatus: 'MISSING',
        causalClaim: false,
        details: { exemplarTraceId },
      });
    }
  }

  return { edges, gaps };
}

/**
 * Strategy 4 — Normalized label correlation (service/route/instance/reporter).
 * @param {import('./evidence-correlation.engine.js').EvidenceItem[]} evidence
 */
export function correlateByNormalizedLabels(evidence) {
  /** @type {CorrelationEdge[]} */
  const edges = [];
  /** @type {Map<string, import('./evidence-correlation.engine.js').EvidenceItem[]>} */
  const buckets = new Map();

  for (const item of evidence) {
    const labels = labelsOf(item);
    if (!labels.serviceId || !labels.route) continue;
    const key = [
      labels.serviceId,
      labels.route,
      labels.serviceInstanceId ?? '',
      labels.reporter ?? '',
      labels.spanKind ?? '',
    ].join('|');
    const list = buckets.get(key) ?? [];
    list.push(item);
    buckets.set(key, list);
  }

  for (const [key, items] of buckets) {
    if (items.length < 2) continue;
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        edges.push({
          relationshipType: 'ASSOCIATED_WITH',
          sourceNodeId: `evidence:${items[i].id}`,
          targetNodeId: `evidence:${items[j].id}`,
          correlationMethod: 'NORMALIZED_LABELS',
          supportingEvidenceIds: [items[i].id, items[j].id],
          validationStatus: 'VERIFIED',
          causalClaim: false,
          details: { labelKey: key },
        });
      }
    }
  }

  return { edges, gaps: /** @type {CorrelationGap[]} */ ([]) };
}

/**
 * Strategy 5 — Temporal correlation (candidate only — never causal proof).
 * @param {import('./evidence-correlation.engine.js').EvidenceItem[]} evidence
 * @param {{ proximityMs?: number }} [opts]
 */
export function correlateByTemporalProximity(evidence, opts = {}) {
  const proximityMs = opts.proximityMs ?? 5_000;
  const maxEdges = opts.maxEdges ?? 100;
  /** @type {CorrelationEdge[]} */
  const edges = [];
  const timed = evidence
    .map((item) => ({
      item,
      ms: item.observedAt ? Date.parse(item.observedAt) : Number.NaN,
    }))
    .filter((row) => !Number.isNaN(row.ms))
    .sort((a, b) => a.ms - b.ms);

  for (let i = 0; i < timed.length; i += 1) {
    if (edges.length >= maxEdges) break;
    for (let j = i + 1; j < timed.length; j += 1) {
      if (edges.length >= maxEdges) break;
      const delta = timed[j].ms - timed[i].ms;
      if (delta > proximityMs) break;
      if (timed[i].item.id === timed[j].item.id) continue;
      edges.push({
        relationshipType: 'OCCURRED_NEAR',
        sourceNodeId: `evidence:${timed[i].item.id}`,
        targetNodeId: `evidence:${timed[j].item.id}`,
        correlationMethod: 'TEMPORAL',
        supportingEvidenceIds: [timed[i].item.id, timed[j].item.id],
        validationStatus: 'CANDIDATE',
        causalClaim: false,
        details: { deltaMs: delta, proximityMs },
      });
    }
  }

  return { edges, gaps: /** @type {CorrelationGap[]} */ ([]) };
}

/**
 * Strategy 6 — Dependency correlation via declared service graph.
 * @param {import('./evidence-correlation.engine.js').EvidenceItem[]} evidence
 * @param {Array<{ callerId: string, calleeId: string }>} topology
 */
export function correlateByDependency(evidence, topology = []) {
  /** @type {CorrelationEdge[]} */
  const edges = [];
  const services = [
    ...new Set(
      evidence
        .map((e) => e.serviceId)
        .filter(Boolean)
        .map(String),
    ),
  ];

  for (const caller of services) {
    for (const callee of services) {
      if (caller === callee) continue;
      if (!isDeclaredUpstream(caller, callee)) continue;
      // Only emit DEPENDS_ON when both services have evidence in the set.
      const callerEv = evidence.filter((e) => e.serviceId === caller).map((e) => e.id);
      const calleeEv = evidence.filter((e) => e.serviceId === callee).map((e) => e.id);
      edges.push({
        relationshipType: 'DEPENDS_ON',
        sourceNodeId: `service:${caller}`,
        targetNodeId: `service:${callee}`,
        correlationMethod: 'DEPENDENCY_GRAPH',
        supportingEvidenceIds: [...callerEv.slice(0, 3), ...calleeEv.slice(0, 3)],
        validationStatus: 'VERIFIED',
        causalClaim: false,
        details: {
          edge: topology.find((e) => e.callerId === caller && e.calleeId === callee) ?? {
            callerId: caller,
            calleeId: callee,
          },
        },
      });
      edges.push({
        relationshipType: 'CALLS',
        sourceNodeId: `service:${caller}`,
        targetNodeId: `service:${callee}`,
        correlationMethod: 'DEPENDENCY_GRAPH',
        supportingEvidenceIds: [...callerEv.slice(0, 2), ...calleeEv.slice(0, 2)],
        validationStatus: 'VERIFIED',
        causalClaim: false,
      });
    }
  }

  return { edges, gaps: /** @type {CorrelationGap[]} */ ([]) };
}

/**
 * Run all strategies and merge (dedupe edges).
 * @param {{
 *   evidence: import('./evidence-correlation.engine.js').EvidenceItem[],
 *   observations?: Array<Record<string, unknown>>,
 *   topology?: Array<{ callerId: string, calleeId: string }>,
 *   proximityMs?: number,
 *   maxRequestEdges?: number,
 *   maxTemporalEdges?: number,
 * }} input
 */
export function runCorrelationStrategies(input) {
  const evidence = input.evidence ?? [];
  const parts = [
    correlateByTraceId(evidence),
    correlateByRequestId(evidence, input.observations ?? [], {
      maxEdges: input.maxRequestEdges ?? 150,
    }),
    correlateByExemplar(evidence),
    correlateByNormalizedLabels(evidence),
    correlateByTemporalProximity(evidence, {
      proximityMs: input.proximityMs,
      maxEdges: input.maxTemporalEdges ?? 100,
    }),
    correlateByDependency(evidence, input.topology ?? []),
  ];

  /** @type {Map<string, CorrelationEdge>} */
  const edgeMap = new Map();
  /** @type {CorrelationGap[]} */
  const gaps = [];

  for (const part of parts) {
    for (const edge of part.edges) {
      const key = [
        edge.relationshipType,
        edge.sourceNodeId,
        edge.targetNodeId,
        edge.correlationMethod,
      ].join('|');
      if (!edgeMap.has(key)) edgeMap.set(key, edge);
    }
    gaps.push(...part.gaps);
  }

  const edges = [...edgeMap.values()];
  return {
    edges,
    gaps,
    verifiedRelationships: edges.filter((e) => e.validationStatus === 'VERIFIED'),
    candidateAssociations: edges.filter((e) => e.validationStatus === 'CANDIDATE'),
  };
}
