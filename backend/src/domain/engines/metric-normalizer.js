import { DomainError } from '../errors/domain-error.js';
import { identityForMetricSample } from './observation-identity.js';
import { mapResourceIdentity, pickAttribute } from './semantic-convention-mapper.js';

/**
 * Normalize a Prometheus / OTLP metric sample into a stable internal contract.
 * @param {Record<string, unknown>} sample
 * @param {{ runId: string, knownServiceIds?: Set<string>|null, source?: string }} options
 */
export function normalizeMetricSample(sample, options) {
  if (!sample || typeof sample !== 'object') {
    throw new DomainError('Malformed metric sample', { code: 'MALFORMED_TELEMETRY' });
  }

  const metricName = String(sample.name ?? sample.metricName ?? '').trim();
  if (!metricName) {
    throw new DomainError('Malformed metric: missing name', { code: 'MALFORMED_TELEMETRY' });
  }

  const metricType = String(sample.type ?? sample.metricType ?? 'unknown').toLowerCase();
  const labels = /** @type {Record<string, unknown>} */ (
    sample.labels ?? sample.attributes ?? {}
  );
  const resource = mapResourceIdentity(
    /** @type {Record<string, unknown>} */ (sample.resource ?? labels),
  );
  const serviceId =
    resource.serviceName ??
    (pickAttribute(labels, 'service.name') == null
      ? null
      : String(pickAttribute(labels, 'service.name')));

  if (!serviceId) {
    throw new DomainError('Malformed metric: missing service identity', {
      code: 'MALFORMED_TELEMETRY',
    });
  }
  if (options.knownServiceIds && !options.knownServiceIds.has(serviceId)) {
    throw new DomainError(`Unknown service identity: ${serviceId}`, {
      code: 'UNKNOWN_SERVICE',
    });
  }

  const sampleAt = String(sample.timestamp ?? sample.sampleAt ?? sample.observedAt ?? '');
  if (!sampleAt || Number.isNaN(Date.parse(sampleAt))) {
    throw new DomainError('Malformed metric: invalid timestamp', { code: 'MALFORMED_TELEMETRY' });
  }

  const value = Number(sample.value);
  if (!Number.isFinite(value)) {
    throw new DomainError('Malformed metric: invalid value', { code: 'MALFORMED_TELEMETRY' });
  }
  if ((metricType === 'counter' || metricType === 'sum') && value < 0) {
    throw new DomainError('Malformed metric: counter value must be >= 0', {
      code: 'MALFORMED_TELEMETRY',
    });
  }

  /** @type {Record<string, string>} */
  const canonicalLabels = {};
  for (const [k, v] of Object.entries(labels)) {
    if (v == null || v === '') continue;
    canonicalLabels[k] = String(v);
  }

  const exemplar = sample.exemplar ?? sample.exemplars?.[0] ?? null;
  const observationKey = identityForMetricSample({
    runId: options.runId,
    source: options.source ?? 'PROMETHEUS',
    metricName,
    labels: canonicalLabels,
    sampleAt,
  });

  return {
    observationKey,
    metricName,
    metricType,
    serviceId,
    sampleAt,
    value,
    labels: canonicalLabels,
    exemplarTraceId: exemplar?.traceId ?? exemplar?.spanTraceId ?? null,
    exemplarSpanId: exemplar?.spanId ?? null,
    hasExemplar: Boolean(exemplar?.traceId || exemplar?.spanId),
    resource,
    raw: sample,
  };
}
