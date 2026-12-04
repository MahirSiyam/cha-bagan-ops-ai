import { DomainError } from '../errors/domain-error.js';
import {
  areConfusableFxServices,
  canonicalServiceIdentity,
  isKnownService,
} from '../policies/mesh-semantics.js';

/**
 * @typedef {object} EvidenceItem
 * @property {string} id
 * @property {string} kind
 * @property {string} [serviceId]
 * @property {string} [observedAt]
 * @property {string|null} [traceId]
 * @property {string|null} [requestKey]
 * @property {string|null} [spanId]
 * @property {Record<string, unknown>} [payload]
 * @property {Record<string, unknown>} [labels]
 * @property {Record<string, unknown>} [queryLocator]
 *
 * @typedef {object} CorrelationInput
 * @property {string} serviceId
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {string} [requestKey]
 * @property {string} [traceId]
 * @property {EvidenceItem[]} evidence
 * @property {Array<Record<string, unknown>>} [observations]
 * @property {Array<Record<string, unknown>>} [configRevisions]
 * @property {Array<Record<string, unknown>>} [controllerStates]
 * @property {Array<{ callerId: string, calleeId: string }>} [topology]
 *
 * @typedef {object} EvidenceBundle
 * @property {string} serviceId
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {EvidenceItem[]} metrics
 * @property {EvidenceItem[]} logs
 * @property {EvidenceItem[]} traces
 * @property {EvidenceItem[]} configRevisions
 * @property {EvidenceItem[]} controllerStates
 * @property {EvidenceItem[]} other
 * @property {string[]} matchedEvidenceIds
 * @property {string[]} rejectedEvidenceIds
 * @property {string[]} warnings
 * @property {object} topology
 */

/**
 * Correlate evidence by exact service, request, trace, time window and labels.
 * Pure — no I/O.
 *
 * @param {CorrelationInput} input
 * @returns {EvidenceBundle}
 */
export function correlateEvidence(input) {
  const serviceId = canonicalServiceIdentity(input.serviceId);
  if (!isKnownService(serviceId)) {
    throw new DomainError(`Unknown service identity: ${serviceId}`, {
      code: 'UNKNOWN_SERVICE',
    });
  }

  const startMs = Date.parse(input.windowStart);
  const endMs = Date.parse(input.windowEnd);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    throw new DomainError('Invalid correlation window', {
      code: 'INVALID_CORRELATION_WINDOW',
    });
  }

  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const matchedEvidenceIds = [];
  /** @type {string[]} */
  const rejectedEvidenceIds = [];

  /** @type {EvidenceBundle} */
  const bundle = {
    serviceId,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    metrics: [],
    logs: [],
    traces: [],
    configRevisions: [],
    controllerStates: [],
    other: [],
    matchedEvidenceIds,
    rejectedEvidenceIds,
    warnings,
    topology: {
      serviceId,
      edges: input.topology ?? [],
      relatedServices: [
        ...new Set(
          (input.topology ?? [])
            .flatMap((e) => [e.callerId, e.calleeId])
            .filter(Boolean),
        ),
      ],
    },
  };

  for (const item of input.evidence ?? []) {
    const itemService = item.serviceId
      ? canonicalServiceIdentity(String(item.serviceId))
      : null;

    if (itemService && !isKnownService(itemService)) {
      rejectedEvidenceIds.push(item.id);
      warnings.push(`Rejected evidence ${item.id}: unknown service ${itemService}`);
      continue;
    }

    if (
      itemService &&
      itemService !== serviceId &&
      areConfusableFxServices(serviceId, itemService)
    ) {
      rejectedEvidenceIds.push(item.id);
      warnings.push(
        `Rejected evidence ${item.id}: refused fx-rates-service/fx-rates-cache confusion`,
      );
      continue;
    }

    if (item.observedAt) {
      const ts = Date.parse(item.observedAt);
      if (Number.isNaN(ts) || ts < startMs || ts > endMs) {
        rejectedEvidenceIds.push(item.id);
        warnings.push(`Rejected evidence ${item.id}: outside time window`);
        continue;
      }
    }

    if (input.traceId && item.traceId && item.traceId !== input.traceId) {
      rejectedEvidenceIds.push(item.id);
      continue;
    }

    if (input.requestKey && item.requestKey && item.requestKey !== input.requestKey) {
      rejectedEvidenceIds.push(item.id);
      continue;
    }

    // Label match: when correlation labels provided on queryLocator/labels, require equality.
    const labels = {
      ...(item.labels ?? {}),
      ...(item.queryLocator ?? {}),
    };
    if (
      labels.service &&
      canonicalServiceIdentity(String(labels.service)) !== serviceId &&
      !bundle.topology.relatedServices.includes(
        canonicalServiceIdentity(String(labels.service)),
      )
    ) {
      rejectedEvidenceIds.push(item.id);
      warnings.push(`Rejected evidence ${item.id}: normalized label service mismatch`);
      continue;
    }

    matchedEvidenceIds.push(item.id);
    const kind = String(item.kind).toUpperCase();
    if (kind === 'METRIC') bundle.metrics.push(item);
    else if (kind === 'LOG') bundle.logs.push(item);
    else if (kind === 'TRACE') bundle.traces.push(item);
    else if (kind === 'CONFIG_REVISION') bundle.configRevisions.push(item);
    else if (kind === 'CONTROLLER') bundle.controllerStates.push(item);
    else bundle.other.push(item);
  }

  // Attach structured revision/controller payloads supplied separately.
  for (const revision of input.configRevisions ?? []) {
    const id = String(revision.id ?? revision.evidenceId ?? '');
    if (!id) continue;
    const mapped = {
      id,
      kind: 'CONFIG_REVISION',
      serviceId: revision.serviceId ? String(revision.serviceId) : serviceId,
      observedAt: revision.committedAt ? String(revision.committedAt) : input.windowEnd,
      payload: revision,
    };
    if (!matchedEvidenceIds.includes(id)) {
      matchedEvidenceIds.push(id);
      bundle.configRevisions.push(mapped);
    }
  }

  for (const controller of input.controllerStates ?? []) {
    const id = String(controller.id ?? controller.evidenceId ?? '');
    if (!id) continue;
    const mapped = {
      id,
      kind: 'CONTROLLER',
      serviceId: controller.serviceId ? String(controller.serviceId) : serviceId,
      observedAt: controller.observedAt
        ? String(controller.observedAt)
        : input.windowEnd,
      payload: controller,
    };
    if (!matchedEvidenceIds.includes(id)) {
      matchedEvidenceIds.push(id);
      bundle.controllerStates.push(mapped);
    }
  }

  return bundle;
}
