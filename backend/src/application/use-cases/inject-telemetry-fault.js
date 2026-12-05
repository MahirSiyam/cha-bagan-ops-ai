import { assessTraceContext } from '../../domain/engines/observation-identity.js';
import { normalizeTraceBundle } from '../../domain/engines/trace-normalizer.js';
import { normalizeMetricSample } from '../../domain/engines/metric-normalizer.js';
import {
  assessBrokenTraceparent,
  assessMissingExemplar,
  assessSplitSamplerSuspicion,
  findingForTelemetryGap,
} from '../../domain/engines/telemetry-quality-policy.js';
import { DomainError } from '../../domain/errors/domain-error.js';
import { ForbiddenError } from '../../domain/errors/http-domain-error.js';

const FAULTS = new Set([
  'broken-traceparent',
  'split-tail-sampler',
  'dropped-exemplars',
  'collector-outage-gap',
]);

/**
 * Controlled fault injection for simulation environments only.
 *
 * @param {{
 *   telemetryHealth: import('../ports/out/telemetry-health.js').TelemetryHealthRepository,
 *   clock: import('../ports/out/clock.js').Clock,
 *   simulationEnabled?: boolean,
 * }} deps
 */
export function createInjectTelemetryFault(deps) {
  /**
   * @param {{
   *   fault: string,
   *   runId?: string|null,
   *   serviceId?: string|null,
   *   payload?: Record<string, unknown>,
   * }} input
   */
  return async function injectTelemetryFault(input) {
    if (deps.simulationEnabled === false) {
      throw new ForbiddenError('Telemetry fault injection is disabled outside simulation');
    }
    if (!FAULTS.has(input.fault)) {
      const err = new DomainError(`Unknown fault: ${input.fault}`, {
        code: 'VALIDATION_ERROR',
      });
      /** @type {any} */ (err).httpStatus = 400;
      throw err;
    }

    const nowIso = deps.clock.nowIso();
    const runId = input.runId ?? null;
    const serviceId = input.serviceId ?? 'payments-api';
    /** @type {object[]} */
    const events = [];

    if (input.fault === 'broken-traceparent') {
      const context = assessTraceContext(
        /** @type {any} */ (input.payload)?.traceId ?? 'not-a-trace',
        /** @type {any} */ (input.payload)?.spanId ?? '1',
        /** @type {any} */ (input.payload)?.parentSpanId ?? 'bad-parent',
      );
      const finding = assessBrokenTraceparent({
        issues: context.issues,
        disconnected: context.disconnected,
        serviceId,
      });
      if (finding) {
        events.push(
          await deps.telemetryHealth.appendQualityEvent({
            runId,
            occurredAt: nowIso,
            code: finding.code,
            severity: finding.severity,
            serviceId,
            message: finding.message,
            details: finding.details ?? {},
          }),
        );
      }
      return {
        fault: input.fault,
        preservedSignals: ['metrics', 'logs'],
        fabricatedLinks: false,
        events,
      };
    }

    if (input.fault === 'split-tail-sampler') {
      const expected = Number(/** @type {any} */ (input.payload)?.expectedSpanCount ?? 4);
      const spans = /** @type {any} */ (input.payload)?.spans ?? [
        {
          traceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          spanId: 'bbbbbbbbbbbbbbbb',
          name: 'server',
          service: serviceId,
          resource: { 'service.name': serviceId },
        },
        {
          traceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          spanId: 'cccccccccccccccc',
          parentSpanId: 'bbbbbbbbbbbbbbbb',
          name: 'client',
          service: serviceId,
          resource: { 'service.name': serviceId },
        },
      ];
      const bundle = normalizeTraceBundle(
        { spans, expectedSpanCount: expected },
        { runId: runId ?? '00000000-0000-0000-0000-000000000000' },
      );
      const finding = assessSplitSamplerSuspicion({
        expectedSpanCount: expected,
        observedSpanCount: bundle.observedSpanCount,
        harnessAdvertised: true,
        collectorSignalsMatch: Boolean(/** @type {any} */ (input.payload)?.collectorSignalsMatch ?? true),
      });
      if (finding) {
        events.push(
          await deps.telemetryHealth.appendQualityEvent({
            runId,
            occurredAt: nowIso,
            code: finding.code,
            severity: finding.severity,
            serviceId,
            message: finding.message,
            details: { ...finding.details, survivingSpans: bundle.spans.length },
          }),
        );
      }
      return {
        fault: input.fault,
        survivingSpans: bundle.spans.length,
        rejected: bundle.rejected.length,
        events,
        remediationHint: 'Use trace-affine load balancing to Collector replicas',
      };
    }

    if (input.fault === 'dropped-exemplars') {
      const sample = normalizeMetricSample(
        {
          name: 'http_requests_total',
          type: 'counter',
          value: 10,
          timestamp: nowIso,
          labels: { 'service.name': serviceId, status_code: '500' },
          exemplar: null,
        },
        { runId: runId ?? '00000000-0000-0000-0000-000000000000' },
      );
      const finding = assessMissingExemplar({
        expectedExemplars: true,
        hasExemplar: sample.hasExemplar,
        metricName: sample.metricName,
      });
      if (finding) {
        events.push(
          await deps.telemetryHealth.appendQualityEvent({
            runId,
            occurredAt: nowIso,
            code: finding.code,
            severity: finding.severity,
            serviceId,
            message: finding.message,
            details: {
              ...finding.details,
              observationKey: sample.observationKey,
              inventedTraceId: false,
            },
          }),
        );
      }
      return {
        fault: input.fault,
        metricPreserved: true,
        observationKey: sample.observationKey,
        inventedTraceId: false,
        events,
      };
    }

    // collector-outage-gap
    const gapStart = String(/** @type {any} */ (input.payload)?.gapStart ?? nowIso);
    const gapEnd = String(/** @type {any} */ (input.payload)?.gapEnd ?? nowIso);
    const gap = await deps.telemetryHealth.recordGap({
      runId,
      source: 'COLLECTOR',
      serviceId,
      gapStart,
      gapEnd,
      reason: 'collector_outage',
      permanent: true,
    });
    const finding = findingForTelemetryGap({
      from: gapStart,
      to: gapEnd,
      source: 'COLLECTOR',
      reason: 'collector_outage',
    });
    events.push(
      await deps.telemetryHealth.appendQualityEvent({
        runId,
        occurredAt: nowIso,
        code: finding.code,
        severity: finding.severity,
        serviceId,
        message: finding.message,
        details: finding.details ?? {},
      }),
    );
    return { fault: input.fault, gap, events, zeroLossClaimed: false };
  };
}
