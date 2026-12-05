import { describe, expect, it } from 'vitest';
import {
  calculateCounterDeltas,
  COMPLETE_72H_MINUTE_BUCKETS,
  enumerateMinuteBuckets,
} from '../../src/domain/engines/counter-delta.engine.js';
import {
  assessTelemetryCoverage,
  evaluateNoDataAlert,
} from '../../src/domain/engines/telemetry-coverage.engine.js';
import {
  evaluateLatencySli,
  latencyBreachedBeforeAvailability,
  mergeHistograms,
} from '../../src/domain/engines/latency-sli.engine.js';
import { evaluateMerchantSlis } from '../../src/domain/engines/merchant-sli.engine.js';
import { evaluateBurnRate } from '../../src/domain/engines/burn-rate.engine.js';
import { calculateErrorBudget } from '../../src/domain/engines/error-budget.engine.js';
import { evaluateHistoricalSlo } from '../../src/domain/engines/historical-slo.engine.js';
import {
  applyLowTrafficGuard,
  LOW_TRAFFIC_DEFAULTS,
} from '../../src/domain/policies/low-traffic.policy.js';
import {
  buildTimeSlices,
  evaluateOccurrences,
  evaluateTimeslices,
  explainStrategyDivergence,
} from '../../src/domain/policies/budgeting-strategies.js';
import { DEFAULT_BURN_TIERS } from '../../src/domain/value-objects/service-topology.js';
import { exportOpenSlo } from '../../src/infrastructure/slo/openslo-export.adapter.js';
import { createInMemorySloAlertRepository } from '../../src/infrastructure/database/in-memory-slo-alert-repository.js';
import { createEvaluateHistoricalSlo } from '../../src/application/use-cases/evaluate-historical-slo.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';

const WINDOW_START = '2026-01-01T00:00:00.000Z';
const WINDOW_END = '2026-01-01T01:00:00.000Z';
const EVAL_AT = '2026-01-01T01:00:00.000Z';

describe('R8 counter delta engine', () => {
  it('computes normal increments without negatives', () => {
    const { deltas, totalsBySeries } = calculateCounterDeltas([
      { seriesKey: 's1', timestamp: '2026-01-01T00:00:00.000Z', value: 10 },
      { seriesKey: 's1', timestamp: '2026-01-01T00:01:00.000Z', value: 15 },
      { seriesKey: 's1', timestamp: '2026-01-01T00:02:00.000Z', value: 20 },
    ]);
    expect(deltas.every((d) => d.delta >= 0)).toBe(true);
    expect(totalsBySeries.s1).toBe(10);
  });

  it('handles counter resets using post-reset value only', () => {
    const { deltas, resetCount, totalsBySeries } = calculateCounterDeltas([
      { seriesKey: 's1', timestamp: '2026-01-01T00:00:00.000Z', value: 100 },
      { seriesKey: 's1', timestamp: '2026-01-01T00:01:00.000Z', value: 3 },
    ]);
    expect(resetCount).toBe(1);
    expect(deltas[0].semantics).toBe('RESET');
    expect(deltas[0].delta).toBe(3);
    expect(totalsBySeries.s1).toBe(3);
    expect(deltas[0].uncertaintyNote).toBeTruthy();
  });

  it('aggregates independently per service instance series', () => {
    const { totalsBySeries } = calculateCounterDeltas([
      { seriesKey: 'svc|i1', timestamp: '2026-01-01T00:00:00.000Z', value: 0 },
      { seriesKey: 'svc|i1', timestamp: '2026-01-01T00:01:00.000Z', value: 5 },
      { seriesKey: 'svc|i2', timestamp: '2026-01-01T00:00:00.000Z', value: 0 },
      { seriesKey: 'svc|i2', timestamp: '2026-01-01T00:01:00.000Z', value: 7 },
    ]);
    expect(totalsBySeries['svc|i1']).toBe(5);
    expect(totalsBySeries['svc|i2']).toBe(7);
  });

  it('ignores duplicates and out-of-order samples for aggregation', () => {
    const { deltas, totalsBySeries } = calculateCounterDeltas([
      { seriesKey: 's1', timestamp: '2026-01-01T00:00:00.000Z', value: 1 },
      { seriesKey: 's1', timestamp: '2026-01-01T00:00:00.000Z', value: 1 },
      { seriesKey: 's1', timestamp: '2026-01-01T00:02:00.000Z', value: 4 },
      { seriesKey: 's1', timestamp: '2026-01-01T00:01:00.000Z', value: 2 },
    ]);
    // After sort: 00:00 v1, 00:00 v1 dup, 00:01 v2, 00:02 v4
    expect(deltas.some((d) => d.duplicate)).toBe(true);
    expect(totalsBySeries.s1).toBe(3);
  });

  it('enumerates 4320 minute buckets for a complete 72h window', () => {
    const start = '2026-01-01T00:00:00.000Z';
    const end = '2026-01-04T00:00:00.000Z';
    const buckets = enumerateMinuteBuckets(start, end);
    expect(buckets.length).toBe(COMPLETE_72H_MINUTE_BUCKETS);
    expect(COMPLETE_72H_MINUTE_BUCKETS).toBe(4320);
  });
});

describe('R8 telemetry coverage and no-data alerts', () => {
  it('marks NO_DATA when no samples arrive', () => {
    const coverage = assessTelemetryCoverage({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      sampleTimestamps: [],
      nowIso: EVAL_AT,
    });
    expect(coverage.status).toBe('NO_DATA');
    expect(coverage.receivedSampleCount).toBe(0);
    expect(coverage.expectedSampleCount).toBe(60);
  });

  it('fires and clears no-data alerts with freshness recovery', () => {
    const fire = evaluateNoDataAlert({
      previousStatus: 'VALID',
      currentStatus: 'NO_DATA',
    });
    expect(fire.fire).toBe(true);
    expect(fire.holdPreviousValid).toBe(true);

    const clear = evaluateNoDataAlert({
      previousStatus: 'NO_DATA',
      currentStatus: 'VALID',
      fresh: true,
    });
    expect(clear.clear).toBe(true);

    const held = evaluateNoDataAlert({
      previousStatus: 'NO_DATA',
      currentStatus: 'PARTIAL',
      fresh: false,
    });
    expect(held.clear).toBe(false);
  });

  it('detects scrape gaps without treating missing data as zero requests', () => {
    const coverage = assessTelemetryCoverage({
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      sampleTimestamps: ['2026-01-01T00:00:00.000Z', '2026-01-01T00:59:00.000Z'],
      nowIso: EVAL_AT,
      policy: { minCoveragePercent: 90 },
    });
    expect(coverage.status).toBe('PARTIAL');
    expect(coverage.gaps.length).toBeGreaterThan(0);
    expect(coverage.missingSampleCount).toBeGreaterThan(0);
  });
});

describe('R8 latency SLI', () => {
  it('computes latency SLI and percentiles from observations', () => {
    const result = evaluateLatencySli({
      serviceId: 'payments-api',
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      thresholdMs: 200,
      objective: 0.99,
      observations: [
        { latencyMs: 50 },
        { latencyMs: 100 },
        { latencyMs: 150 },
        { latencyMs: 250 },
        { latencyMs: 300 },
      ],
    });
    expect(result.eligibleCount).toBe(5);
    expect(result.withinThresholdCount).toBe(3);
    expect(result.sli).toBe(0.6);
    expect(result.p50Ms).toBe(150);
    expect(result.p95Ms).toBe(300);
  });

  it('merges histograms before percentile (no average of p95)', () => {
    const merged = mergeHistograms([
      { counts: { '0.1': 5, '0.5': 10, '1': 10 }, count: 10, unit: 'seconds' },
      { counts: { '0.1': 0, '0.5': 5, '1': 10 }, count: 10, unit: 'seconds' },
    ]);
    expect(merged.count).toBe(20);
    expect(merged.counts['0.5']).toBe(15);
  });

  it('detects latency degradation before availability failure (queueing)', () => {
    expect(
      latencyBreachedBeforeAvailability({
        latencySli: 0.8,
        latencyObjective: 0.99,
        availabilitySli: 1,
        availabilityObjective: 0.999,
      }),
    ).toBe(true);
  });
});

describe('R8 merchant SLI — M-1007 mandatory demo', () => {
  it('identifies M-1007 100% failure while aggregate stays healthy', () => {
    /** @type {any[]} */
    const observations = [];
    // Healthy aggregate: 99 successes from other merchants
    for (let i = 0; i < 99; i += 1) {
      observations.push({
        merchantId: 'M-1001',
        serviceId: 'payments-api',
        route: '/pay',
        outcome: 'SUCCESS',
        observationKey: `ok-${i}`,
        observedAt: WINDOW_START,
      });
    }
    // M-1007: 1 failure (100% of its traffic)
    observations.push({
      merchantId: 'M-1007',
      serviceId: 'payments-api',
      route: '/pay',
      outcome: 'ERROR',
      observationKey: 'm1007-1',
      observedAt: WINDOW_START,
    });

    const result = evaluateMerchantSlis({
      serviceId: 'payments-api',
      observations,
      objective: 0.999,
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      minEligibleRequests: 1,
    });

    const m1007 = result.merchants.find((m) => m.merchantId === 'M-1007');
    expect(m1007).toBeTruthy();
    expect(m1007.eligibleCount).toBe(1);
    expect(m1007.failureCount).toBe(1);
    expect(m1007.availabilitySli).toBe(0);
    expect(m1007.status).toBe('BREACHED');
    expect(m1007.affectedRoutes).toContain('/pay');

    expect(result.aggregate.aggregation).toBe('REQUEST_WEIGHTED');
    expect(result.aggregate.eligibleCount).toBe(100);
    expect(result.aggregate.availabilitySli).toBe(0.99);
    expect(result.aggregate.availabilitySli).toBeGreaterThan(0.9);

    const breachedOnly = result.merchants.filter((m) => m.status === 'BREACHED');
    expect(breachedOnly.map((m) => m.merchantId)).toEqual(['M-1007']);
  });
});

describe('R8 low-traffic guard', () => {
  it('holds ordinary burn and documents defaults', () => {
    expect(LOW_TRAFFIC_DEFAULTS.minEligibleRequestsPerWindow).toBe(20);
    const held = applyLowTrafficGuard({
      eligibleCount: 3,
      failureCount: 3,
      minEligibleRequests: 20,
    });
    expect(held.decision).toBe('LOW_TRAFFIC');
    expect(held.holdOrdinaryBurn).toBe(true);
    expect(held.completeFailureVisible).toBe(true);
    expect(held.reason).toMatch(/ordinary burn held/i);
  });

  it('allows burn when traffic meets threshold', () => {
    const ok = applyLowTrafficGuard({ eligibleCount: 50, failureCount: 5 });
    expect(ok.decision).toBe('ALLOW');
    expect(ok.holdOrdinaryBurn).toBe(false);
  });
});

describe('R8 Occurrences vs Timeslices', () => {
  it('evaluates occurrences request-weighted', () => {
    const r = evaluateOccurrences({ goodEligible: 90, totalEligible: 100 });
    expect(r.strategy).toBe('OCCURRENCES');
    expect(r.sli).toBe(0.9);
  });

  it('never classifies unobserved timeslices as good', () => {
    const r = evaluateTimeslices({
      sliceDurationSeconds: 60,
      slices: [
        { start: 'a', end: 'b', observed: false, missingTelemetry: true, meetsCondition: true },
        { start: 'c', end: 'd', observed: true, meetsCondition: true, eligibleCount: 10 },
        { start: 'e', end: 'f', observed: true, lowTraffic: true, meetsCondition: true, eligibleCount: 1 },
      ],
    });
    expect(r.goodSlices).toBe(1);
    expect(r.validSlices).toBe(1);
    expect(r.missingOrUnobservedSlices).toBe(1);
    expect(r.lowTrafficSlices).toBe(1);
  });

  it('builds configurable equal-duration slices', () => {
    const slices = buildTimeSlices(WINDOW_START, WINDOW_END, 900);
    expect(slices.length).toBe(4);
  });

  it('demonstrates Occurrences vs Timeslices divergence on bursty workload', () => {
    // Occurrences: 90 good / 100 = 0.90
    // Timeslices: 1 bad busy slice + 9 perfect empty-ish → only valid slices counted
    const occ = evaluateOccurrences({ goodEligible: 90, totalEligible: 100 });
    const ts = evaluateTimeslices({
      sliceDurationSeconds: 60,
      slices: [
        { start: '1', end: '2', observed: true, meetsCondition: false, eligibleCount: 91 },
        ...Array.from({ length: 9 }, (_, i) => ({
          start: String(i),
          end: String(i + 1),
          observed: true,
          meetsCondition: true,
          eligibleCount: 1,
        })),
      ],
    });
    expect(occ.sli).toBe(0.9);
    expect(ts.sli).toBe(0.9);
    // Force divergence: 1 bad + 1 good valid → 0.5 timeslices vs 0.9 occurrences
    const divergent = evaluateTimeslices({
      sliceDurationSeconds: 60,
      slices: [
        { start: '1', end: '2', observed: true, meetsCondition: false, eligibleCount: 91 },
        { start: '3', end: '4', observed: true, meetsCondition: true, eligibleCount: 9 },
      ],
    });
    const comparison = explainStrategyDivergence({
      occurrencesSli: occ.sli,
      timeslicesSli: divergent.sli,
    });
    expect(divergent.sli).toBe(0.5);
    expect(comparison.diverges).toBe(true);
    expect(comparison.explanation).toMatch(/burst/i);
  });
});

describe('R8 multi-window burn tiers and low-traffic hold', () => {
  it('supports all four mandatory burn tiers', () => {
    expect(DEFAULT_BURN_TIERS).toHaveLength(4);
    expect(DEFAULT_BURN_TIERS.map((t) => t.threshold)).toEqual([14.4, 6, 3, 1]);
  });

  it('holds FIRED when low-traffic guard applies', () => {
    const observations = Array.from({ length: 5 }, (_, i) => ({
      observationKey: `e${i}`,
      serviceId: 'payments-api',
      route: '/pay',
      outcome: 'ERROR',
      attemptNumber: 1,
      isCanary: false,
      meshRejected: false,
      onEdgePath: true,
      observedAt: new Date(Date.parse(EVAL_AT) - 60_000).toISOString(),
    }));
    const result = evaluateBurnRate({
      serviceId: 'payments-api',
      evaluatedAt: EVAL_AT,
      objective: 0.999,
      exclusionRules: [],
      observations,
      telemetrySpanSeconds: 3600,
      applyLowTraffic: true,
      minEligibleRequests: 20,
    });
    expect(result.tiers.some((t) => t.decision === 'HELD_LOW_TRAFFIC')).toBe(true);
  });
});

describe('R8 error budget honesty for 72h data', () => {
  it('does not claim measured 30-day budget from short coverage', () => {
    const budget = calculateErrorBudget({
      serviceId: 'payments-api',
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      objective: 0.999,
      exclusionRules: [],
      observations: [
        {
          observationKey: '1',
          serviceId: 'payments-api',
          route: '/pay',
          outcome: 'SUCCESS',
          attemptNumber: 1,
          isCanary: false,
          meshRejected: false,
          onEdgePath: true,
          observedAt: WINDOW_START,
        },
      ],
      telemetrySpanSeconds: 72 * 3600,
      windowDays: 30,
    });
    expect(budget.basis).toBe('INSUFFICIENT_DATA');
    expect(budget.reason).toMatch(/not fabricating/i);
  });
});

describe('R8 historical orchestration', () => {
  it('evaluates 72h-capable pipeline with coverage, merchants, strategies', () => {
    const result = evaluateHistoricalSlo({
      serviceId: 'payments-api',
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      evaluatedAt: EVAL_AT,
      objective: 0.999,
      latencyThresholdMs: 200,
      latencyObjective: 0.99,
      minEligibleRequests: 5,
      observations: [
        {
          observationKey: 'a',
          merchantId: 'M-1007',
          serviceId: 'payments-api',
          route: '/pay',
          outcome: 'ERROR',
          attemptNumber: 1,
          isCanary: false,
          meshRejected: false,
          onEdgePath: true,
          observedAt: '2026-01-01T00:30:00.000Z',
          latencyMs: 500,
        },
        {
          observationKey: 'b',
          merchantId: 'M-1001',
          serviceId: 'payments-api',
          route: '/pay',
          outcome: 'SUCCESS',
          attemptNumber: 1,
          isCanary: false,
          meshRejected: false,
          onEdgePath: true,
          observedAt: '2026-01-01T00:31:00.000Z',
          latencyMs: 80,
        },
      ],
      counterSamples: [
        { seriesKey: 'req|i1', timestamp: '2026-01-01T00:00:00.000Z', value: 0 },
        { seriesKey: 'req|i1', timestamp: '2026-01-01T00:30:00.000Z', value: 10 },
        { seriesKey: 'req|i1', timestamp: '2026-01-01T00:31:00.000Z', value: 2 }, // reset
      ],
    });

    expect(result.domainEvents).toContain('slo_evaluated');
    expect(result.domainEvents).toContain('counter_reset_detected');
    expect(result.counters.resetCount).toBe(1);
    expect(result.occurrences.strategy).toBe('OCCURRENCES');
    expect(result.timeslices.strategy).toBe('TIMESLICES');
    expect(result.merchants.merchants.some((m) => m.merchantId === 'M-1007')).toBe(true);
    expect(result.latency?.exceedingThresholdCount).toBeGreaterThan(0);
    expect(result.burn.tiers).toHaveLength(4);
  });
});

describe('R8 OpenSLO export', () => {
  it('exports valid OpenSLO document with documented limitations', () => {
    const exported = exportOpenSlo({
      id: 'cfg-1',
      serviceId: 'payments-api',
      name: 'payments-availability',
      objective: 0.999,
      windowDays: 30,
      budgetingStrategy: 'OCCURRENCES',
      exclusionRules: ['ACTIVE_CANARY'],
      minEligibleRequests: 20,
      burnTiers: [...DEFAULT_BURN_TIERS],
      version: 2,
    });
    expect(exported.format).toBe('openslo');
    expect(exported.document.apiVersion).toBe('openslo/v1');
    expect(exported.document.kind).toBe('SLO');
    expect(exported.yaml).toMatch(/apiVersion: openslo\/v1/);
    expect(exported.limitations.length).toBeGreaterThan(0);
    expect(exported.document.metadata.annotations['cha-bagan.ops/exclusion-rules']).toContain(
      'ACTIVE_CANARY',
    );
  });
});

describe('R8 alert repository dedupe', () => {
  it('does not duplicate firing alerts for continuing conditions', async () => {
    const alerts = createInMemorySloAlertRepository();
    const a1 = await alerts.upsertFiring({
      sloConfigId: '00000000-0000-0000-0000-000000000001',
      alertType: 'NO_DATA',
      scopeKey: 'cfg',
      serviceId: 'payments-api',
      reason: 'gap',
    });
    const a2 = await alerts.upsertFiring({
      sloConfigId: '00000000-0000-0000-0000-000000000001',
      alertType: 'NO_DATA',
      scopeKey: 'cfg',
      serviceId: 'payments-api',
      reason: 'gap still',
    });
    expect(a1.id).toBe(a2.id);
    const list = await alerts.list({ status: 'FIRING' });
    expect(list).toHaveLength(1);
  });
});

describe('R8 evaluate-historical use case', () => {
  it('persists alert state for scrape gap NO_DATA', async () => {
    const alerts = createInMemorySloAlertRepository();
    const uc = createEvaluateHistoricalSlo({
      sloAlerts: alerts,
      clock: createSystemClockAdapter(),
    });
    await uc({
      serviceId: 'payments-api',
      sloConfigId: '00000000-0000-0000-0000-000000000099',
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      evaluatedAt: EVAL_AT,
      objective: 0.999,
      observations: [],
      counterSamples: [],
      persist: false,
    });
    const items = await alerts.list({ alertType: 'NO_DATA' });
    expect(items.length).toBe(1);
    expect(items[0].status).toBe('FIRING');
  });
});
