/**
 * Evidence graph construction (R9). Pure — correlation ≠ causation.
 *
 * @typedef {object} EvidenceGraphNode
 * @property {string} id
 * @property {string} type
 * @property {Record<string, unknown>} [attributes]
 *
 * @typedef {object} EvidenceGraphEdge
 * @property {string} id
 * @property {string} relationshipType
 * @property {string} sourceNodeId
 * @property {string} targetNodeId
 * @property {string} correlationMethod
 * @property {string[]} supportingEvidenceIds
 * @property {'VERIFIED'|'CANDIDATE'|'REJECTED'|'MISSING'} validationStatus
 * @property {boolean} causalClaim
 * @property {Record<string, unknown>} [details]
 *
 * @typedef {object} EvidenceGraph
 * @property {EvidenceGraphNode[]} nodes
 * @property {EvidenceGraphEdge[]} edges
 */

const NODE_TYPES = new Set([
  'INCIDENT',
  'SERVICE',
  'ROUTE',
  'REQUEST',
  'METRIC_SERIES',
  'LOG_RECORD',
  'TRACE',
  'SPAN',
  'CONFIGURATION_REVISION',
  'CHANGE_EVENT',
  'CONTROLLER_STATE',
  'EVIDENCE_GAP',
]);

/**
 * @param {string} type
 * @param {string} id
 * @param {Record<string, unknown>} [attributes]
 * @returns {EvidenceGraphNode}
 */
export function graphNode(type, id, attributes = {}) {
  const normalized = String(type).toUpperCase();
  if (!NODE_TYPES.has(normalized)) {
    return { id, type: 'LOG_RECORD', attributes: { ...attributes, originalType: type } };
  }
  return { id, type: normalized, attributes };
}

/**
 * @param {{
 *   incidentId: string,
 *   serviceId: string,
 *   evidence: import('./evidence-correlation.engine.js').EvidenceItem[],
 *   relationships: import('./evidence-correlation-strategies.engine.js').CorrelationEdge[],
 *   gaps?: import('./evidence-correlation-strategies.engine.js').CorrelationGap[],
 *   routes?: string[],
 *   maxNodes?: number,
 *   maxEdges?: number,
 * }} input
 * @returns {EvidenceGraph}
 */
export function buildEvidenceGraph(input) {
  /** @type {Map<string, EvidenceGraphNode>} */
  const nodes = new Map();
  const add = (node) => {
    if (!nodes.has(node.id) && nodes.size < (input.maxNodes ?? 500)) {
      nodes.set(node.id, node);
    }
  };

  add(
    graphNode('INCIDENT', `incident:${input.incidentId}`, {
      incidentId: input.incidentId,
    }),
  );
  add(
    graphNode('SERVICE', `service:${input.serviceId}`, {
      serviceId: input.serviceId,
    }),
  );
  add({
    id: `incident:${input.incidentId}`,
    type: 'INCIDENT',
    attributes: { incidentId: input.incidentId },
  });

  for (const route of input.routes ?? []) {
    add(graphNode('ROUTE', `route:${input.serviceId}:${route}`, { route }));
  }

  for (const item of input.evidence ?? []) {
    const kind = String(item.kind).toUpperCase();
    let type = 'LOG_RECORD';
    if (kind === 'METRIC') type = 'METRIC_SERIES';
    else if (kind === 'LOG') type = 'LOG_RECORD';
    else if (kind === 'TRACE') type = 'TRACE';
    else if (kind === 'CONFIG_REVISION') type = 'CONFIGURATION_REVISION';
    else if (kind === 'CONTROLLER') type = 'CONTROLLER_STATE';
    else if (kind === 'DEPLOYMENT' || kind === 'AUDIT') type = 'CHANGE_EVENT';
    else if (kind === 'REQUEST') type = 'REQUEST';

    add(
      graphNode(type, `evidence:${item.id}`, {
        evidenceId: item.id,
        kind,
        serviceId: item.serviceId,
        traceId: item.traceId,
        requestKey: item.requestKey,
      }),
    );

    if (item.serviceId) {
      add(graphNode('SERVICE', `service:${item.serviceId}`, { serviceId: item.serviceId }));
    }
    if (item.traceId) {
      add(graphNode('TRACE', `trace:${item.traceId}`, { traceId: item.traceId }));
    }
    if (item.spanId) {
      add(
        graphNode('SPAN', `span:${item.spanId}`, {
          spanId: item.spanId,
          traceId: item.traceId,
        }),
      );
    }
    if (item.requestKey) {
      add(
        graphNode('REQUEST', `request:${item.requestKey}`, {
          requestKey: item.requestKey,
        }),
      );
    }
  }

  for (const [index, gap] of (input.gaps ?? []).entries()) {
    add(
      graphNode('EVIDENCE_GAP', `gap:${gap.gapType}:${index}`, {
        gapType: gap.gapType,
        reason: gap.reason,
        attributionImpact: gap.attributionImpact,
      }),
    );
  }

  /** @type {EvidenceGraphEdge[]} */
  const edges = [];
  const maxEdges = input.maxEdges ?? 1_000;

  // Incident observed on primary service.
  edges.push({
    id: `edge:observed:${input.incidentId}:${input.serviceId}`,
    relationshipType: 'OBSERVED_ON',
    sourceNodeId: `incident:${input.incidentId}`,
    targetNodeId: `service:${input.serviceId}`,
    correlationMethod: 'INVESTIGATION_SCOPE',
    supportingEvidenceIds: [],
    validationStatus: 'VERIFIED',
    causalClaim: false,
  });

  for (const [index, rel] of (input.relationships ?? []).entries()) {
    if (edges.length >= maxEdges) break;
    // Enforce: temporal edges must remain non-causal.
    const causalClaim =
      rel.correlationMethod === 'TEMPORAL' ? false : Boolean(rel.causalClaim);
    edges.push({
      id: `edge:${index}:${rel.relationshipType}:${rel.sourceNodeId}:${rel.targetNodeId}`,
      relationshipType: rel.relationshipType,
      sourceNodeId: rel.sourceNodeId,
      targetNodeId: rel.targetNodeId,
      correlationMethod: rel.correlationMethod,
      supportingEvidenceIds: rel.supportingEvidenceIds ?? [],
      validationStatus: rel.validationStatus,
      causalClaim,
      details: rel.details,
    });
    // Ensure endpoints exist as nodes when referenced.
    if (!nodes.has(rel.sourceNodeId) && nodes.size < (input.maxNodes ?? 500)) {
      nodes.set(rel.sourceNodeId, {
        id: rel.sourceNodeId,
        type: inferNodeType(rel.sourceNodeId),
        attributes: {},
      });
    }
    if (!nodes.has(rel.targetNodeId) && nodes.size < (input.maxNodes ?? 500)) {
      nodes.set(rel.targetNodeId, {
        id: rel.targetNodeId,
        type: inferNodeType(rel.targetNodeId),
        attributes: {},
      });
    }
  }

  return { nodes: [...nodes.values()], edges };
}

/**
 * @param {string} nodeId
 */
function inferNodeType(nodeId) {
  if (nodeId.startsWith('incident:')) return 'INCIDENT';
  if (nodeId.startsWith('service:')) return 'SERVICE';
  if (nodeId.startsWith('route:')) return 'ROUTE';
  if (nodeId.startsWith('request:')) return 'REQUEST';
  if (nodeId.startsWith('trace:')) return 'TRACE';
  if (nodeId.startsWith('span:')) return 'SPAN';
  if (nodeId.startsWith('gap:')) return 'EVIDENCE_GAP';
  if (nodeId.startsWith('evidence:')) return 'LOG_RECORD';
  return 'LOG_RECORD';
}
