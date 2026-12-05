import { createHash } from 'node:crypto';
import { DomainError } from '../../domain/errors/domain-error.js';
import {
  normalizeLogEvidence,
  normalizeMetricEvidence,
  normalizeRequestObservation,
  normalizeTraceEvidence,
} from '../../domain/engines/telemetry-normalizer.js';
import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * Collect metrics/logs/traces/changes, normalize via ACL, persist evidence.
 * Telemetry source failures are soft-failed so incident history remains readable.
 *
 * @param {{
 *   metricsQuery: import('../ports/out/metrics-query.js').MetricsQuery,
 *   logQuery: import('../ports/out/log-query.js').LogQuery,
 *   traceQuery: import('../ports/out/trace-query.js').TraceQuery,
 *   changeEvent: import('../ports/out/change-event.js').ChangeEvent,
 *   evidence: import('../ports/out/evidence-repository.js').EvidenceRepository,
 *   telemetry: import('../ports/out/telemetry-repository.js').TelemetryRepository,
 *   services: import('../ports/out/service-repository.js').ServiceRepository | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createCollectObservations(deps) {
  /**
   * @param {{
   *   runId: string,
   *   serviceId: string,
   *   from: string,
   *   to: string,
   *   observations?: Array<Record<string, unknown>>,
   * }} input
   */
  return async function collectObservations(input) {
    /** @type {string[]} */
    const warnings = [];
    /** @type {string[]} */
    const evidenceIds = [];
    let observationsStored = 0;
    let duplicatesSkipped = 0;

    /** @type {Set<string>|null} */
    let knownServiceIds = null;
    if (deps.services) {
      const services = await deps.services.list({ activeOnly: false });
      knownServiceIds = new Set(services.map((s) => s.id));
    }

    const safeQuery = async (label, work) => {
      try {
        return await work();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warnings.push(`${label}: ${message}`);
        return null;
      }
    };

    const metrics = await safeQuery('metrics', () =>
      deps.metricsQuery.query({
        service: input.serviceId,
        from: input.from,
        to: input.to,
      }),
    );
    if (metrics) {
      const normalized = normalizeMetricEvidence(metrics);
      // Do not persist empty shells — only real adapter results become evidence.
      if ((normalized.samples ?? []).length > 0) {
        const sourceKey = digestKey({
          runId: input.runId,
          kind: 'METRIC',
          service: input.serviceId,
          from: input.from,
          to: input.to,
          samples: normalized.samples.length,
        });
        const stored = await appendEvidenceDeduped(deps.evidence, {
          runId: input.runId,
          kind: 'METRIC',
          source: 'prometheus-or-fixture',
          sourceKey,
          serviceId: input.serviceId,
          observedAt: input.to,
          windowStart: input.from,
          windowEnd: input.to,
          traceId: null,
          spanId: null,
          requestKey: null,
          queryLocator: { service: input.serviceId, from: input.from, to: input.to },
          payload: /** @type {Record<string, unknown>} */ (normalized),
          contentDigest: sourceKey,
        });
        if (stored.created) evidenceIds.push(stored.record.id);
        if (stored.duplicate) duplicatesSkipped += 1;
      } else {
        warnings.push('metrics: query returned 0 samples (no METRIC evidence stored)');
      }
    }

    const logs = await safeQuery('logs', () =>
      deps.logQuery.query({
        service: input.serviceId,
        from: input.from,
        to: input.to,
      }),
    );
    if (logs) {
      const normalized = normalizeLogEvidence(logs);
      if ((normalized.entries ?? []).length > 0) {
        const sourceKey = digestKey({
          runId: input.runId,
          kind: 'LOG',
          service: input.serviceId,
          from: input.from,
          to: input.to,
          count: normalized.entries.length,
        });
        const stored = await appendEvidenceDeduped(deps.evidence, {
          runId: input.runId,
          kind: 'LOG',
          source: 'loki-or-fixture',
          sourceKey,
          serviceId: input.serviceId,
          observedAt: input.to,
          windowStart: input.from,
          windowEnd: input.to,
          traceId: null,
          spanId: null,
          requestKey: null,
          queryLocator: { service: input.serviceId, from: input.from, to: input.to },
          payload: /** @type {Record<string, unknown>} */ (normalized),
          contentDigest: sourceKey,
        });
        if (stored.created) evidenceIds.push(stored.record.id);
        if (stored.duplicate) duplicatesSkipped += 1;
      } else {
        warnings.push('logs: query returned 0 entries (no LOG evidence stored)');
      }
    }

    const traces = await safeQuery('traces', () =>
      deps.traceQuery.query({
        service: input.serviceId,
        from: input.from,
        to: input.to,
      }),
    );
    if (traces) {
      const normalized = normalizeTraceEvidence(traces);
      if ((normalized.spans ?? []).length > 0) {
        const sourceKey = digestKey({
          runId: input.runId,
          kind: 'TRACE',
          service: input.serviceId,
          traceId: traces.traceId,
          spanCount: normalized.spans.length,
        });
        const stored = await appendEvidenceDeduped(deps.evidence, {
          runId: input.runId,
          kind: 'TRACE',
          source: 'tempo-or-fixture',
          sourceKey,
          serviceId: input.serviceId,
          observedAt: input.to,
          windowStart: input.from,
          windowEnd: input.to,
          traceId: traces.traceId ?? null,
          spanId: normalized.spans[0]?.spanId ?? null,
          requestKey: null,
          queryLocator: { service: input.serviceId, traceId: traces.traceId },
          payload: /** @type {Record<string, unknown>} */ (normalized),
          contentDigest: sourceKey,
        });
        if (stored.created) evidenceIds.push(stored.record.id);
        if (stored.duplicate) duplicatesSkipped += 1;
      } else {
        warnings.push('traces: query returned 0 spans (no TRACE evidence stored)');
      }
    }

    const changes = await safeQuery('changes', () =>
      deps.changeEvent.listChanges({
        service: input.serviceId,
        runId: input.runId,
        from: input.from,
        to: input.to,
      }),
    );
    if (changes) {
      for (const change of changes) {
        const kind =
          change.type === 'GIT_COMMIT'
            ? 'CONFIG_REVISION'
            : change.type === 'DEPLOYMENT'
              ? 'DEPLOYMENT'
              : 'AUDIT';
        const sourceKey = String(change.id);
        const stored = await appendEvidenceDeduped(deps.evidence, {
          runId: input.runId,
          kind,
          source: change.type.toLowerCase(),
          sourceKey,
          serviceId: input.serviceId,
          observedAt: change.timestamp,
          windowStart: null,
          windowEnd: null,
          traceId: null,
          spanId: null,
          requestKey: null,
          queryLocator: { changeId: change.id, type: change.type },
          payload: {
            summary: change.summary,
            metadata: change.metadata ?? {},
            original: change,
          },
          contentDigest: sourceKey,
        });
        if (stored.created) evidenceIds.push(stored.record.id);
        if (stored.duplicate) duplicatesSkipped += 1;
      }
    }

    // Normalize first (anti-corruption), then persist. A bulk append is used when the
    // repository supports it so large telemetry batches do not cost one round trip each.
    /** @type {Array<ReturnType<typeof normalizeRequestObservation>>} */
    const normalizedBatch = [];
    for (const raw of input.observations ?? []) {
      try {
        normalizedBatch.push(normalizeRequestObservation(raw, { knownServiceIds }));
      } catch (error) {
        if (
          error instanceof DomainError &&
          (error.code === 'UNKNOWN_SERVICE' || error.code === 'MALFORMED_TELEMETRY')
        ) {
          warnings.push(error.message);
          continue;
        }
        throw error;
      }
    }

    const toRecord = (/** @type {ReturnType<typeof normalizeRequestObservation>} */ normalized) => ({
      runId: input.runId,
      observationKey: normalized.observationKey,
      requestKey: normalized.requestKey,
      observedAt: normalized.observedAt,
      serviceId: normalized.serviceId,
      route: normalized.route,
      outcome: normalized.outcome,
      statusCode: normalized.statusCode,
      attemptNumber: normalized.attemptNumber,
      isCanary: normalized.isCanary,
      meshRejected: normalized.meshRejected,
      onEdgePath: normalized.onEdgePath,
      latencyMs: normalized.latencyMs,
      traceId: normalized.traceId,
      raw: normalized.raw,
    });

    if (normalizedBatch.length > 0 && typeof deps.telemetry.appendObservations === 'function') {
      const result = await deps.telemetry.appendObservations(normalizedBatch.map(toRecord));
      observationsStored += result.inserted;
      duplicatesSkipped += result.duplicates;
    } else {
      for (const normalized of normalizedBatch) {
        try {
          await deps.telemetry.appendObservation(toRecord(normalized));
          observationsStored += 1;
        } catch (error) {
          if (error instanceof ConflictError) {
            duplicatesSkipped += 1;
          } else {
            throw error;
          }
        }
      }
    }

    return {
      runId: input.runId,
      evidenceIds,
      observationsStored,
      duplicatesSkipped,
      warnings,
      collectedAt: deps.clock.nowIso(),
      collectedAtBst: deps.clock.formatBst
        ? deps.clock.formatBst(deps.clock.now())
        : undefined,
    };
  };
}

/**
 * @param {unknown} value
 */
function digestKey(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);
}

/**
 * @param {import('../ports/out/evidence-repository.js').EvidenceRepository} evidence
 * @param {Parameters<import('../ports/out/evidence-repository.js').EvidenceRepository['append']>[0]} record
 */
async function appendEvidenceDeduped(evidence, record) {
  try {
    const saved = await evidence.append(record);
    return { created: true, duplicate: false, record: saved };
  } catch (error) {
    if (error instanceof ConflictError) {
      return { created: false, duplicate: true, record: { id: 'duplicate' } };
    }
    throw error;
  }
}
