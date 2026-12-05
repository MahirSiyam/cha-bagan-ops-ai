import { DomainError } from '../errors/domain-error.js';
import { DEFAULT_BURN_TIERS } from '../value-objects/service-topology.js';
import { applyLowTrafficGuard } from '../policies/low-traffic.policy.js';
import { evaluateSli } from './sli.engine.js';

/**
 * @typedef {object} BurnTierConfig
 * @property {number} tier
 * @property {number} longSeconds
 * @property {number} shortSeconds
 * @property {number} threshold
 *
 * @typedef {object} BurnRateEngineInput
 * @property {string} serviceId
 * @property {string} evaluatedAt
 * @property {number} objective
 * @property {string[]} exclusionRules
 * @property {BurnTierConfig[]} [tiers]
 * @property {import('../policies/exclusion-specifications.js').ObservationLike[]} [observations]
 * @property {'REQUESTS'|'METRICS'} [source]
 * @property {import('./sli.engine.js').MetricWindowCounts} [metricCounts]
 * @property {Record<number, import('./sli.engine.js').MetricWindowCounts>} [metricCountsByWindowSeconds]
 *   per-window aggregate counts (key = window length in seconds). When present, each burn
 *   window uses its own counts; a missing window is reported as zero eligible requests.
 * @property {Record<string, unknown>} [assumptions]
 * @property {number} [telemetrySpanSeconds] available contiguous telemetry coverage ending at evaluatedAt
 * @property {number} [minEligibleRequests] R8 low-traffic guard (default: disabled / allow all)
 * @property {boolean} [applyLowTraffic] when true, hold FIRED when long window is low-traffic
 *
 * @typedef {object} BurnTierResult
 * @property {number} tier
 * @property {number} threshold
 * @property {number} longSeconds
 * @property {number} shortSeconds
 * @property {'FIRED'|'NOT_FIRED'|'INSUFFICIENT_DATA'|'HELD_LOW_TRAFFIC'} decision
 * @property {string} reason
 * @property {import('./sli.engine.js').SliEngineResult|null} longWindow
 * @property {import('./sli.engine.js').SliEngineResult|null} shortWindow
 * @property {object} [lowTraffic]
 */

/**
 * Multi-window burn-rate evaluation.
 * Burn rate = eligible error rate / (1 - objective).
 * A tier fires only when BOTH long and short windows meet/exceed threshold.
 *
 * @param {BurnRateEngineInput} input
 * @returns {{ serviceId: string, evaluatedAt: string, tiers: BurnTierResult[], anyFired: boolean }}
 */
export function evaluateBurnRate(input) {
  if (!(input.objective > 0 && input.objective < 1)) {
    throw new DomainError('objective must be in (0,1)', { code: 'INVALID_BURN_INPUT' });
  }

  const tiers = input.tiers?.length ? input.tiers : DEFAULT_BURN_TIERS;
  const evaluatedAtMs = Date.parse(input.evaluatedAt);
  if (Number.isNaN(evaluatedAtMs)) {
    throw new DomainError('evaluatedAt must be ISO timestamp', {
      code: 'INVALID_BURN_INPUT',
    });
  }

  const coverageSeconds = resolveCoverageSeconds(input);
  const simulation = Boolean(
    input.assumptions?.simulateMissingHistory === true ||
      input.assumptions?.simulation === true,
  );

  /** @type {BurnTierResult[]} */
  const results = [];

  for (const tier of tiers) {
    const longOk = coverageSeconds >= tier.longSeconds || simulation;
    const shortOk = coverageSeconds >= tier.shortSeconds || simulation;

    if (!longOk || !shortOk) {
      results.push({
        tier: tier.tier,
        threshold: tier.threshold,
        longSeconds: tier.longSeconds,
        shortSeconds: tier.shortSeconds,
        decision: 'INSUFFICIENT_DATA',
        reason: `Telemetry coverage ${coverageSeconds}s is insufficient for tier ${tier.tier} windows (${tier.longSeconds}s / ${tier.shortSeconds}s)${
          simulation ? '' : '; provide assumptions.simulateMissingHistory to document simulated history'
        }`,
        longWindow: null,
        shortWindow: null,
      });
      continue;
    }

    const longWindow = evaluateWindow(input, tier.longSeconds, evaluatedAtMs, simulation);
    const shortWindow = evaluateWindow(input, tier.shortSeconds, evaluatedAtMs, simulation);

    const longBurn = longWindow.burnRate;
    const shortBurn = shortWindow.burnRate;

    if (longBurn == null || shortBurn == null) {
      results.push({
        tier: tier.tier,
        threshold: tier.threshold,
        longSeconds: tier.longSeconds,
        shortSeconds: tier.shortSeconds,
        decision: 'INSUFFICIENT_DATA',
        reason: 'Zero eligible requests in one or both windows',
        longWindow,
        shortWindow,
      });
      continue;
    }

    const wouldFire = longBurn >= tier.threshold && shortBurn >= tier.threshold;
    /** @type {ReturnType<typeof applyLowTrafficGuard>|null} */
    let lowTraffic = null;
    if (input.applyLowTraffic && wouldFire) {
      lowTraffic = applyLowTrafficGuard({
        eligibleCount: longWindow.eligibleCount,
        failureCount: longWindow.failureCount,
        errorRate: longWindow.rawErrorRate,
        minEligibleRequests: input.minEligibleRequests,
      });
      if (lowTraffic.holdOrdinaryBurn) {
        results.push({
          tier: tier.tier,
          threshold: tier.threshold,
          longSeconds: tier.longSeconds,
          shortSeconds: tier.shortSeconds,
          decision: 'HELD_LOW_TRAFFIC',
          reason: lowTraffic.reason ?? 'Low-traffic guard held ordinary burn alert',
          longWindow,
          shortWindow,
          lowTraffic,
        });
        continue;
      }
    }

    results.push({
      tier: tier.tier,
      threshold: tier.threshold,
      longSeconds: tier.longSeconds,
      shortSeconds: tier.shortSeconds,
      decision: wouldFire ? 'FIRED' : 'NOT_FIRED',
      reason: wouldFire
        ? `Long burn ${longBurn.toFixed(4)} and short burn ${shortBurn.toFixed(4)} both >= ${tier.threshold}`
        : `Requires both windows >= ${tier.threshold} (long=${longBurn.toFixed(4)}, short=${shortBurn.toFixed(4)})`,
      longWindow,
      shortWindow,
      ...(lowTraffic ? { lowTraffic } : {}),
    });
  }

  return {
    serviceId: input.serviceId,
    evaluatedAt: input.evaluatedAt,
    tiers: results,
    anyFired: results.some((r) => r.decision === 'FIRED'),
  };
}

/**
 * @param {BurnRateEngineInput} input
 * @returns {number}
 */
function resolveCoverageSeconds(input) {
  if (Number.isFinite(input.telemetrySpanSeconds)) {
    return /** @type {number} */ (input.telemetrySpanSeconds);
  }
  const observations = input.observations ?? [];
  if (observations.length === 0) {
    return 0;
  }
  const times = observations
    .map((o) => Date.parse(/** @type {any} */ (o).observedAt ?? /** @type {any} */ (o).observed_at))
    .filter((t) => !Number.isNaN(t));
  if (times.length === 0) {
    return 0;
  }
  return Math.max(0, (Math.max(...times) - Math.min(...times)) / 1000);
}

/**
 * @param {BurnRateEngineInput} input
 * @param {number} windowSeconds
 * @param {number} evaluatedAtMs
 * @param {boolean} simulation
 */
function evaluateWindow(input, windowSeconds, evaluatedAtMs, simulation) {
  const windowEnd = new Date(evaluatedAtMs).toISOString();
  const windowStart = new Date(evaluatedAtMs - windowSeconds * 1000).toISOString();
  const startMs = evaluatedAtMs - windowSeconds * 1000;

  if (input.source === 'METRICS' || input.metricCounts || input.metricCountsByWindowSeconds) {
    const perWindow = input.metricCountsByWindowSeconds;
    const counts = perWindow
      ? (perWindow[windowSeconds] ?? { observedCount: 0, successCount: 0, failureCount: 0 })
      : input.metricCounts;
    return evaluateSli({
      serviceId: input.serviceId,
      windowStart,
      windowEnd,
      objective: input.objective,
      exclusionRules: input.exclusionRules,
      source: 'METRICS',
      metricCounts: counts,
      assumptions: {
        ...(input.assumptions ?? {}),
        ...(simulation ? { simulatedWindowSeconds: windowSeconds } : {}),
      },
    });
  }

  const observations = (input.observations ?? []).filter((o) => {
    const ts = Date.parse(
      /** @type {any} */ (o).observedAt ?? /** @type {any} */ (o).observed_at,
    );
    return !Number.isNaN(ts) && ts >= startMs && ts <= evaluatedAtMs;
  });

  const result = evaluateSli({
    serviceId: input.serviceId,
    windowStart,
    windowEnd,
    objective: input.objective,
    exclusionRules: input.exclusionRules,
    source: 'REQUESTS',
    observations,
    assumptions: {
      ...(input.assumptions ?? {}),
      ...(simulation ? { simulatedWindowSeconds: windowSeconds } : {}),
    },
  });

  if (simulation && result.coverage === 'COMPLETE') {
    return { ...result, coverage: 'SIMULATED' };
  }
  return result;
}
