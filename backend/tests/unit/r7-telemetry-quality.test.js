import { describe, expect, it } from 'vitest';
import {
  assessTraceContext,
  identityForMetricSample,
  identityForTraceSpan,
} from '../../src/domain/engines/observation-identity.js';
import {
  allowsAttribution,
  assessBrokenTraceparent,
  assessMissingExemplar,
  assessSplitSamplerSuspicion,
  classifyPlatformCollectionState,
  classifySourceStatus,
} from '../../src/domain/engines/telemetry-quality-policy.js';
import { normalizeMetricSample } from '../../src/domain/engines/metric-normalizer.js';
import { normalizeTraceSpan, normalizeTraceBundle } from '../../src/domain/engines/trace-normalizer.js';
import { mapHttpAttributes, pickAttribute } from '../../src/domain/engines/semantic-convention-mapper.js';
import { createInMemoryTelemetryHealthRepository } from '../../src/infrastructure/database/in-memory-telemetry-health-repository.js';
import { createAssessTelemetryHealth } from '../../src/application/use-cases/assess-telemetry-health.js';
import { createInjectTelemetryFault } from '../../src/application/use-cases/inject-telemetry-fault.js';

describe('R7 observation identity', () => {
  it('is stable for metric samples and distinct across runs', () => {
    const a = identityForMetricSample({
      runId: 'run-1',
      metricName: 'http_requests_total',
      labels: { b: '2', a: '1' },
      sampleAt: '2026-01-01T00:00:00.000Z',
    });
    const b = identityForMetricSample({
      runId: 'run-1',
      metricName: 'http_requests_total',
      labels: { a: '1', b: '2' },
      sampleAt: '2026-01-01T00:00:00.000Z',
    });
    const c = identityForMetricSample({
      runId: 'run-2',
      metricName: 'http_requests_total',
      labels: { a: '1', b: '2' },
      sampleAt: '2026-01-01T00:00:00.000Z',
    });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('identifies spans by trace+span within a run', () => {
    const key = identityForTraceSpan({
      runId: 'run-1',
      traceId: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      spanId: 'BBBBBBBBBBBBBBBB',
    });
    expect(key).toContain('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(key).toContain('bbbbbbbbbbbbbbbb');
  });
});

describe('R7 semantic convention mapper', () => {
  it('maps old and new HTTP attributes', () => {
    expect(pickAttribute({ 'http.status_code': 503 }, 'http.response.status_code')).toBe(503);
    expect(mapHttpAttributes({ 'http.method': 'GET', 'http.target': '/v1' }).path).toBe('/v1');
  });
});

describe('R7 quality policies', () => {
  it('classifies unavailable collector as platform DEGRADED', () => {
    const result = classifyPlatformCollectionState({
      collector: 'UNAVAILABLE',
      prometheus: 'HEALTHY',
      loki: 'HEALTHY',
      tempo: 'HEALTHY',
      nowIso: '2026-01-01T00:02:00.000Z',
    });
    expect(result.state).toBe('DEGRADED');
    expect(allowsAttribution(result.state)).toBe(false);
  });

  it('does not treat every metric without exemplars as faulty', () => {
    expect(
      assessMissingExemplar({ expectedExemplars: false, hasExemplar: false, metricName: 'up' }),
    ).toBeNull();
  });

  it('reports missing exemplars only when expected', () => {
    const finding = assessMissingExemplar({
      expectedExemplars: true,
      hasExemplar: false,
      metricName: 'http_requests_total',
    });
    expect(finding?.code).toBe('MISSING_EXEMPLAR');
  });

  it('requires harness advertisement before suspecting split sampler', () => {
    expect(
      assessSplitSamplerSuspicion({
        expectedSpanCount: 4,
        observedSpanCount: 2,
        harnessAdvertised: false,
        collectorSignalsMatch: true,
      }),
    ).toBeNull();
    expect(
      assessSplitSamplerSuspicion({
        expectedSpanCount: 4,
        observedSpanCount: 2,
        harnessAdvertised: true,
        collectorSignalsMatch: true,
      })?.code,
    ).toBe('SPLIT_SAMPLER_SUSPECTED');
  });

  it('detects broken traceparent without inventing ids', () => {
    const ctx = assessTraceContext('bad', 'also-bad', null);
    const finding = assessBrokenTraceparent({ issues: ctx.issues, disconnected: ctx.disconnected });
    expect(finding?.code).toBe('BROKEN_TRACEPARENT');
    expect(ctx.traceId == null || ctx.issues.length > 0).toBe(true);
  });

  it('marks stale available sources as DEGRADED', () => {
    expect(
      classifySourceStatus(
        {
          source: 'prometheus',
          available: true,
          lastSuccessAt: '2026-01-01T00:00:00.000Z',
          lagMs: 200000,
          lastError: null,
        },
        '2026-01-01T00:05:00.000Z',
        { freshnessMs: 90_000 },
      ),
    ).toBe('DEGRADED');
  });
});

describe('R7 normalizers', () => {
  it('normalizes metric samples with observation keys', () => {
    const sample = normalizeMetricSample(
      {
        name: 'http_requests_total',
        type: 'counter',
        value: 3,
        timestamp: '2026-01-01T00:00:00.000Z',
        labels: { 'service.name': 'payments-api', status_code: '200' },
      },
      { runId: 'run-1' },
    );
    expect(sample.serviceId).toBe('payments-api');
    expect(sample.observationKey).toContain('metric:');
  });

  it('rejects broken spans and preserves valid ones in a bundle', () => {
    const bundle = normalizeTraceBundle(
      {
        expectedSpanCount: 2,
        spans: [
          {
            traceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            spanId: 'bbbbbbbbbbbbbbbb',
            service: 'payments-api',
            resource: { 'service.name': 'payments-api' },
          },
          { traceId: 'nope', spanId: 'x', service: 'payments-api' },
        ],
      },
      { runId: 'run-1' },
    );
    expect(bundle.spans).toHaveLength(1);
    expect(bundle.rejected).toHaveLength(1);
    expect(bundle.spans[0].parentSpanId).toBeNull();
  });

  it('never invents a parent span id', () => {
    const span = normalizeTraceSpan(
      {
        traceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        spanId: 'bbbbbbbbbbbbbbbb',
        service: 'payments-api',
        resource: { 'service.name': 'payments-api' },
      },
      { runId: 'run-1' },
    );
    expect(span.parentSpanId).toBeNull();
  });
});

describe('R7 assess + fault injection use cases', () => {
  it('persists a DEGRADED snapshot when collector is down', async () => {
    const repo = createInMemoryTelemetryHealthRepository();
    const assess = createAssessTelemetryHealth({
      collectorHealth: {
        async probe() {
          return {
            available: false,
            latencyMs: 5,
            lastError: 'connection refused',
            checkedAt: '2026-01-01T00:00:00.000Z',
          };
        },
      },
      metricsQuery: {
        async health() {
          return { available: true, latencyMs: 1, lastError: null };
        },
      },
      logQuery: {
        async health() {
          return { available: true, latencyMs: 1, lastError: null };
        },
      },
      traceQuery: {
        async health() {
          return { available: true, latencyMs: 1, lastError: null };
        },
      },
      telemetryHealth: repo,
      clock: { nowIso: () => '2026-01-01T00:00:00.000Z' },
    });

    const snapshot = await assess();
    expect(snapshot.platformState).toBe('DEGRADED');
    expect(snapshot.attributionAllowed).toBe(false);
    expect(snapshot.sources.find((s) => s.kind === 'COLLECTOR')?.status).toBe('UNAVAILABLE');
  });

  it('accepts Prom/Loki { status: UP } health payloads as available', async () => {
    const repo = createInMemoryTelemetryHealthRepository();
    const assess = createAssessTelemetryHealth({
      collectorHealth: {
        async probe() {
          return { available: true, latencyMs: 1, lastError: null, checkedAt: '2026-01-01T00:00:00.000Z' };
        },
      },
      metricsQuery: {
        async health() {
          return { status: 'UP', latencyMs: 2, error: null };
        },
      },
      logQuery: {
        async health() {
          return { status: 'UP', latencyMs: 3, error: null };
        },
      },
      traceQuery: {
        async health() {
          return { available: true, latencyMs: 4, lastError: null };
        },
      },
      telemetryHealth: repo,
      clock: { nowIso: () => '2026-01-01T00:00:00.000Z' },
    });
    const snapshot = await assess();
    expect(snapshot.platformState).toBe('NORMAL');
    expect(snapshot.sources.every((s) => s.status === 'HEALTHY')).toBe(true);
  });

  it('records fault findings without fabricating trace links', async () => {
    const repo = createInMemoryTelemetryHealthRepository();
    const inject = createInjectTelemetryFault({
      telemetryHealth: repo,
      clock: { nowIso: () => '2026-01-01T00:00:00.000Z' },
      simulationEnabled: true,
    });

    const broken = await inject({ fault: 'broken-traceparent', serviceId: 'payments-api' });
    expect(broken.fabricatedLinks).toBe(false);
    expect(broken.events[0].code).toBe('BROKEN_TRACEPARENT');

    const exemplars = await inject({ fault: 'dropped-exemplars', serviceId: 'payments-api' });
    expect(exemplars.inventedTraceId).toBe(false);
    expect(exemplars.events[0].code).toBe('MISSING_EXEMPLAR');

    const split = await inject({
      fault: 'split-tail-sampler',
      payload: { expectedSpanCount: 4, collectorSignalsMatch: true },
    });
    expect(split.events[0].code).toBe('SPLIT_SAMPLER_SUSPECTED');

    const gap = await inject({
      fault: 'collector-outage-gap',
      payload: {
        gapStart: '2026-01-01T00:00:00.000Z',
        gapEnd: '2026-01-01T00:01:30.000Z',
      },
    });
    expect(gap.zeroLossClaimed).toBe(false);
    expect((await repo.listGaps()).length).toBe(1);
  });

  it('dedupes identical metric observation keys', () => {
    const a = normalizeMetricSample(
      {
        name: 'http_requests_total',
        type: 'counter',
        value: 1,
        timestamp: '2026-01-01T00:00:00.000Z',
        labels: { 'service.name': 'payments-api' },
      },
      { runId: 'run-1' },
    );
    const b = normalizeMetricSample(
      {
        name: 'http_requests_total',
        type: 'counter',
        value: 99,
        timestamp: '2026-01-01T00:00:00.000Z',
        labels: { 'service.name': 'payments-api' },
      },
      { runId: 'run-1' },
    );
    expect(a.observationKey).toBe(b.observationKey);
  });
});
