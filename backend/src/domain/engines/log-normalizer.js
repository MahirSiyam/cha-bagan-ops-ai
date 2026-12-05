import { DomainError } from '../errors/domain-error.js';
import { identityForLogEvent } from './observation-identity.js';
import { mapHttpAttributes, mapResourceIdentity, mapTraceIds } from './semantic-convention-mapper.js';

/**
 * Normalize a structured log / Loki entry into the internal contract.
 * @param {Record<string, unknown>} entry
 * @param {{ runId: string, knownServiceIds?: Set<string>|null, source?: string }} options
 */
export function normalizeLogEntry(entry, options) {
  if (!entry || typeof entry !== 'object') {
    throw new DomainError('Malformed log entry', { code: 'MALFORMED_TELEMETRY' });
  }

  const fields = /** @type {Record<string, unknown>} */ (
    entry.fields ?? entry.labels ?? entry
  );
  const resource = mapResourceIdentity(fields);
  const serviceId =
    resource.serviceName ??
    (typeof entry.serviceId === 'string'
      ? entry.serviceId
      : typeof entry.service === 'string'
        ? entry.service
        : null);

  if (!serviceId) {
    throw new DomainError('Malformed log: missing service identity', {
      code: 'MALFORMED_TELEMETRY',
    });
  }
  if (options.knownServiceIds && !options.knownServiceIds.has(serviceId)) {
    throw new DomainError(`Unknown service identity: ${serviceId}`, {
      code: 'UNKNOWN_SERVICE',
    });
  }

  const observedAt = String(entry.timestamp ?? entry.observedAt ?? fields.timestamp ?? '');
  if (!observedAt || Number.isNaN(Date.parse(observedAt))) {
    throw new DomainError('Malformed log: invalid timestamp', { code: 'MALFORMED_TELEMETRY' });
  }

  const http = mapHttpAttributes(fields);
  const ids = mapTraceIds(fields);
  const producerEventId =
    entry.eventId ?? fields.event_id ?? fields.eventId ?? entry.id ?? null;
  const message = String(entry.message ?? fields.message ?? fields.body ?? '');

  const observationKey = identityForLogEvent({
    runId: options.runId,
    source: options.source ?? 'LOKI',
    producerEventId: producerEventId == null ? null : String(producerEventId),
    fingerprintMaterial: producerEventId
      ? null
      : `${serviceId}|${observedAt}|${message}|${http.statusCode ?? ''}|${ids.traceId ?? ''}`,
  });

  return {
    observationKey,
    serviceId,
    observedAt,
    message,
    statusCode: http.statusCode,
    responseFlags: http.responseFlags,
    traceId: ids.traceId,
    spanId: ids.spanId,
    resource,
    raw: entry,
  };
}
