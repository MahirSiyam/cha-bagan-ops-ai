import { DomainError } from '../errors/domain-error.js';
import {
  calculateCounterDeltas,
  COMPLETE_72H_MINUTE_BUCKETS,
  enumerateMinuteBuckets,
} from './counter-delta.engine.js';
import { assessTelemetryCoverage, evaluateNoDataAlert } from './telemetry-coverage.engine.js';
import { evaluateSli } from './sli.engine.js';
import { evaluateLatencySli } from './latency-sli.engine.js';
import { evaluateMerchantSlis } from './merchant-sli.engine.js';
import { evaluateBurnRate } from './burn-rate.engine.js';
import { calculateErrorBudget } from './error-budget.engine.js';
import { applyLowTrafficGuard } from '../policies/low-traffic.policy.js';
import {
  buildTimeSlices,
  evaluateOccurrences,
  evaluateTimeslices,
  explainStrategyDivergence,
} from '../policies/budgeting-strategies.js';
import { DEFAULT_BURN_TIERS, DEFAULT_EXCLUSION_RULES } from '../value-objects/service-topology.js';

/**
 * Historical SLO evaluation orchestrator (R8) — pure domain pipes over 72h counters.
 * Does not invent missing telemetry or claim 30-day budgets from 72h data.
 *
 * @typedef {object} HistoricalSloInput
 * @property {string} serviceId
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {string} evaluatedAt  — Clock port value (fixture time during replay)
 * @property {number} objective
 * @property {string[]} [exclusionRules]
 * @property {import('./counter-delta.engine.js').CounterSample[]} [counterSamples]
 * @property {import('../policies/exclusion-specifications.js').ObservationLike[]} [observations]
 * @property {import('./merchant-sli.engine.js').MerchantObservation[]} [merchantObservations]
 * @property {number} [latencyThresholdMs]
 * @property {number} [latencyObjective]
 * @property {'OCCURRENCES'|'TIMESLICES'} [budgetingStrategy]
 * @property {number} [sliceDurationSeconds]
 * @property {number} [sliceCondition]  — min success ratio for a valid timeslice
 * @property {number} [minEligibleRequests]
 * @property {number} [minCoveragePercent]
 * @property {number} [freshnessMs]
 * @property {string|null} [previousEvaluationStatus]
 * @property {import('./burn-rate.engine.js').BurnTierConfig[]} [burnTiers]
 * @property {number} [configVersion]
 * @property {Record<string, unknown>} [assumptions]
 */

/**
 * @param {HistoricalSloInput} input
 */
export function evaluateHistoricalSlo(input) {
  if (!input?.serviceId || !input?.windowStart || !input?.windowEnd || !input?.evaluatedAt) {
    throw new DomainError('serviceId, window, and evaluatedAt are required', {
      code: 'INVALID_HISTORICAL_SLO_INPUT',
    });
  }
  if (!(input.objective > 0 && input.objective < 1)) {
    throw new DomainError('objective must be in (0,1)', {
      code: 'INVALID_HISTORICAL_SLO_INPUT',
    });
  }

  const exclusionRules = input.exclusionRules ?? [...DEFAULT_EXCLUSION_RULES];
  const strategy = input.budgetingStrategy ?? 'OCCURRENCES';
  const sliceDurationSeconds = input.sliceDurationSeconds ?? 60;
  const sliceCondition = input.sliceCondition ?? input.objective;
  const minEligible = input.minEligibleRequests ?? 20;
  const configVersion = input.configVersion ?? 1;

  const minuteBuckets = enumerateMinuteBuckets(input.windowStart, input.windowEnd);
  const isComplete72h = minuteBuckets.length === COMPLETE_72H_MINUTE_BUCKETS;

  const counterResult = calculateCounterDeltas(input.counterSamples ?? []);

  const sampleTimestamps = [
    ...(input.counterSamples ?? []).map((s) => s.timestamp),
    ...(input.observations ?? []).map((o) =>
      String(/** @type {any} */ (o).observedAt ?? /** @type {any} */ (o).observed_at ?? ''),
    ),
  ].filter(Boolean);

  const coverage = assessTelemetryCoverage({
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    sampleTimestamps,
    nowIso: input.evaluatedAt,
    eligibleCount: undefined,
    policy: {
      minCoveragePercent: input.minCoveragePercent,
      freshnessMs: input.freshnessMs,
      minEligibleRequests: minEligible,
    },
  });

  const noDataAlert = evaluateNoDataAlert({
    previousStatus: input.previousEvaluationStatus,
    currentStatus: coverage.status,
    fresh: coverage.fresh,
  });

  const availability = evaluateSli({
    serviceId: input.serviceId,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    objective: input.objective,
    exclusionRules,
    source: 'REQUESTS',
    observations: input.observations ?? [],
    assumptions: {
      ...(input.assumptions ?? {}),
      budgetingStrategy: strategy,
      configVersion,
      counterResetCount: counterResult.resetCount,
    },
  });

  const lowTraffic = applyLowTrafficGuard({
    eligibleCount: availability.eligibleCount,
    failureCount: availability.failureCount,
    errorRate: availability.rawErrorRate,
    minEligibleRequests: minEligible,
  });

  /** @type {string} */
  let evaluationStatus = coverage.status;
  if (coverage.status !== 'NO_DATA' && lowTraffic.decision === 'LOW_TRAFFIC') {
    evaluationStatus = 'LOW_TRAFFIC';
  }

  const latency =
    input.latencyThresholdMs != null && input.latencyObjective != null
      ? evaluateLatencySli({
          serviceId: input.serviceId,
          windowStart: input.windowStart,
          windowEnd: input.windowEnd,
          thresholdMs: input.latencyThresholdMs,
          objective: input.latencyObjective,
          observations: (input.observations ?? []).map((o) => ({
            latencyMs: /** @type {any} */ (o).latencyMs ?? /** @type {any} */ (o).latency_ms,
            outcome: /** @type {any} */ (o).outcome,
            excluded: false,
          })),
        })
      : null;

  const merchants = evaluateMerchantSlis({
    serviceId: input.serviceId,
    observations: input.merchantObservations ?? deriveMerchantObservations(input.observations ?? []),
    objective: input.objective,
    exclusionRules,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    latencyThresholdMs: input.latencyThresholdMs,
    latencyObjective: input.latencyObjective,
    minEligibleRequests: minEligible,
  });

  const occurrences = evaluateOccurrences({
    goodEligible: availability.successCount,
    totalEligible: availability.eligibleCount,
  });

  const timeslices = buildAndEvaluateTimeslices({
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    sliceDurationSeconds,
    sliceCondition,
    observations: input.observations ?? [],
    exclusionRules,
    serviceId: input.serviceId,
    objective: input.objective,
    minEligiblePerSlice: Math.max(1, Math.floor(minEligible / 10)),
    sampleTimestamps,
  });

  const strategyComparison = explainStrategyDivergence({
    occurrencesSli: occurrences.sli,
    timeslicesSli: timeslices.sli,
  });

  const selectedSli = strategy === 'TIMESLICES' ? timeslices.sli : occurrences.sli;

  const burn = evaluateBurnRate({
    serviceId: input.serviceId,
    evaluatedAt: input.evaluatedAt,
    objective: input.objective,
    exclusionRules,
    tiers: input.burnTiers ?? [...DEFAULT_BURN_TIERS],
    observations: input.observations ?? [],
    telemetrySpanSeconds: coverage.receivedSampleCount * 60,
    applyLowTraffic: true,
    minEligibleRequests: minEligible,
    assumptions: input.assumptions,
  });

  const latencyBurn =
    latency && input.latencyObjective != null
      ? evaluateBurnRate({
          serviceId: input.serviceId,
          evaluatedAt: input.evaluatedAt,
          objective: input.latencyObjective,
          exclusionRules: [],
          tiers: input.burnTiers ?? [...DEFAULT_BURN_TIERS],
          source: 'METRICS',
          metricCountsByWindowSeconds: buildLatencyMetricWindows(
            input.observations ?? [],
            input.evaluatedAt,
            input.latencyThresholdMs ?? 0,
            input.burnTiers ?? [...DEFAULT_BURN_TIERS],
          ),
          telemetrySpanSeconds: coverage.receivedSampleCount * 60,
          applyLowTraffic: true,
          minEligibleRequests: minEligible,
          assumptions: { ...(input.assumptions ?? {}), sliType: 'LATENCY' },
        })
      : null;

  const budget = calculateErrorBudget({
    serviceId: input.serviceId,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    objective: input.objective,
    exclusionRules,
    observations: input.observations ?? [],
    telemetrySpanSeconds: coverage.receivedSampleCount * 60,
    assumptions: {
      ...(input.assumptions ?? {}),
      note: '72h dataset is not a complete 30-day error-budget history',
      measuredWindowSeconds: coverage.receivedSampleCount * 60,
      budgetingStrategy: strategy,
    },
  });

  /** @type {string[]} */
  const domainEvents = ['slo_evaluated'];
  if (counterResult.resetCount > 0) domainEvents.push('counter_reset_detected');
  if (coverage.gaps.length > 0) domainEvents.push('scrape_gap_detected');
  if (noDataAlert.fire) domainEvents.push('no_data_alert_fired');
  if (noDataAlert.clear) domainEvents.push('no_data_alert_cleared');
  if (latency?.sli != null && input.latencyObjective != null && latency.sli < input.latencyObjective) {
    domainEvents.push('latency_slo_breached');
  }
  for (const m of merchants.merchants) {
    if (m.status === 'BREACHED') {
      domainEvents.push('merchant_slo_breached');
      break;
    }
  }
  if (burn.anyFired) domainEvents.push('burn_alert_fired');
  if (burn.tiers.some((t) => t.decision === 'HELD_LOW_TRAFFIC')) {
    domainEvents.push('evaluation_held_low_traffic');
  }

  return {
    serviceId: input.serviceId,
    evaluatedAt: input.evaluatedAt,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    configVersion,
    budgetingStrategy: strategy,
    evaluationStatus,
    isComplete72h,
    expectedMinuteBuckets: minuteBuckets.length,
    complete72hMinuteBuckets: COMPLETE_72H_MINUTE_BUCKETS,
    counters: {
      resetCount: counterResult.resetCount,
      ambiguousCount: counterResult.ambiguousCount,
      totalsBySeries: counterResult.totalsBySeries,
      deltas: counterResult.deltas,
    },
    coverage,
    noDataAlert,
    lowTraffic,
    availability: {
      ...availability,
      selectedSli,
      evaluationStatus,
    },
    latency,
    merchants,
    occurrences,
    timeslices,
    strategyComparison,
    burn,
    latencyBurn,
    budget,
    domainEvents,
  };
}

/**
 * @param {object} args
 */
function buildAndEvaluateTimeslices(args) {
  const boundaries = buildTimeSlices(
    args.windowStart,
    args.windowEnd,
    args.sliceDurationSeconds,
  );
  const slices = boundaries.map((b) => {
    const startMs = Date.parse(b.start);
    const endMs = Date.parse(b.end);
    const inSlice = (args.observations ?? []).filter((o) => {
      const ts = Date.parse(
        /** @type {any} */ (o).observedAt ?? /** @type {any} */ (o).observed_at,
      );
      return !Number.isNaN(ts) && ts >= startMs && ts < endMs;
    });
    const hasTelemetry = (args.sampleTimestamps ?? []).some((ts) => {
      const ms = Date.parse(ts);
      return !Number.isNaN(ms) && ms >= startMs && ms < endMs;
    });
    if (!hasTelemetry && inSlice.length === 0) {
      return {
        ...b,
        observed: false,
        missingTelemetry: true,
        lowTraffic: false,
        meetsCondition: false,
        eligibleCount: 0,
      };
    }
    const sli = evaluateSli({
      serviceId: args.serviceId,
      windowStart: b.start,
      windowEnd: b.end,
      objective: args.objective,
      exclusionRules: args.exclusionRules,
      observations: inSlice,
    });
    const lowTraffic = sli.eligibleCount > 0 && sli.eligibleCount < args.minEligiblePerSlice;
    const meetsCondition =
      sli.sli != null && !lowTraffic && sli.sli >= args.sliceCondition;
    return {
      ...b,
      observed: true,
      missingTelemetry: false,
      lowTraffic,
      meetsCondition,
      eligibleCount: sli.eligibleCount,
      sli: sli.sli,
    };
  });

  return {
    ...evaluateTimeslices({
      slices,
      sliceDurationSeconds: args.sliceDurationSeconds,
    }),
    slices,
  };
}

/**
 * @param {any[]} observations
 */
function deriveMerchantObservations(observations) {
  return observations
    .filter((o) => o.merchantId || o.merchant_id)
    .map((o) => ({
      merchantId: String(o.merchantId ?? o.merchant_id),
      serviceId: String(o.serviceId ?? o.service_id),
      route: String(o.route ?? '/'),
      outcome: String(o.outcome ?? 'UNKNOWN').toUpperCase(),
      latencyMs: o.latencyMs ?? o.latency_ms ?? null,
      isCanary: Boolean(o.isCanary ?? o.is_canary),
      meshRejected: Boolean(o.meshRejected ?? o.mesh_rejected),
      onEdgePath: o.onEdgePath ?? o.on_edge_path ?? true,
      attemptNumber: Number(o.attemptNumber ?? o.attempt_number ?? 1),
      observedAt: String(o.observedAt ?? o.observed_at ?? ''),
      observationKey: o.observationKey ?? o.observation_key,
      requestKey: o.requestKey ?? o.request_key ?? null,
    }));
}

/**
 * Build per-window metric counts for latency burn (success = within threshold).
 * @param {any[]} observations
 * @param {string} evaluatedAt
 * @param {number} thresholdMs
 * @param {import('./burn-rate.engine.js').BurnTierConfig[]} tiers
 */
function buildLatencyMetricWindows(observations, evaluatedAt, thresholdMs, tiers) {
  const endMs = Date.parse(evaluatedAt);
  /** @type {Record<number, import('./sli.engine.js').MetricWindowCounts>} */
  const byWindow = {};
  const windows = new Set();
  for (const t of tiers) {
    windows.add(t.longSeconds);
    windows.add(t.shortSeconds);
  }
  for (const seconds of windows) {
    const startMs = endMs - seconds * 1000;
    const inWindow = observations.filter((o) => {
      const ts = Date.parse(o.observedAt ?? o.observed_at);
      const lat = o.latencyMs ?? o.latency_ms;
      return !Number.isNaN(ts) && ts >= startMs && ts <= endMs && lat != null;
    });
    const within = inWindow.filter((o) => Number(o.latencyMs ?? o.latency_ms) <= thresholdMs);
    byWindow[seconds] = {
      observedCount: inWindow.length,
      successCount: within.length,
      failureCount: inWindow.length - within.length,
    };
  }
  return byWindow;
}
