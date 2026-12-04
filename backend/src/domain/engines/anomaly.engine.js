import { evaluateBurnRate } from './burn-rate.engine.js';
import { evaluateSli } from './sli.engine.js';
import { calculateErrorBudget } from './error-budget.engine.js';

/**
 * Deterministic anomaly / incident-signal detection from SLO engines.
 * No LLM.
 *
 * @typedef {object} AnomalyEngineInput
 * @property {string} serviceId
 * @property {string} evaluatedAt
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {number} objective
 * @property {number} [windowDays]
 * @property {string[]} exclusionRules
 * @property {import('../policies/exclusion-specifications.js').ObservationLike[]} [observations]
 * @property {'REQUESTS'|'METRICS'} [source]
 * @property {import('./sli.engine.js').MetricWindowCounts} [metricCounts]
 * @property {Record<number, import('./sli.engine.js').MetricWindowCounts>} [metricCountsByWindowSeconds]
 * @property {Record<string, unknown>} [assumptions]
 * @property {number} [telemetrySpanSeconds]
 * @property {import('./burn-rate.engine.js').BurnTierConfig[]} [tiers]
 * @property {number} [minEligibleRequests] minimum eligible requests before an incident is justified (default 1)
 *
 * @typedef {object} AnomalySignal
 * @property {string} code
 * @property {'INFO'|'WARNING'|'CRITICAL'} severity
 * @property {string} message
 * @property {Record<string, unknown>} [details]
 *
 * @typedef {object} AnomalyEngineResult
 * @property {string} serviceId
 * @property {boolean} anomalyDetected  any WARNING/CRITICAL signal (includes data-quality warnings)
 * @property {boolean} incidentWorthy    a real, eligible, user-visible failure signal (SLI/burn/budget)
 * @property {string|null} notWorthyReason why an anomaly did not justify an incident
 * @property {AnomalySignal[]} signals
 * @property {import('./sli.engine.js').SliEngineResult} sli
 * @property {ReturnType<typeof evaluateBurnRate>} burn
 * @property {import('./error-budget.engine.js').ErrorBudgetEngineResult} budget
 */

/**
 * @param {AnomalyEngineInput} input
 * @returns {AnomalyEngineResult}
 */
export function detectAnomaly(input) {
  const sli = evaluateSli({
    serviceId: input.serviceId,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    objective: input.objective,
    exclusionRules: input.exclusionRules,
    source: input.source,
    observations: input.observations,
    metricCounts: input.metricCounts,
    assumptions: input.assumptions,
  });

  const burn = evaluateBurnRate({
    serviceId: input.serviceId,
    evaluatedAt: input.evaluatedAt,
    objective: input.objective,
    exclusionRules: input.exclusionRules,
    observations: input.observations,
    source: input.source,
    metricCounts: input.metricCounts,
    metricCountsByWindowSeconds: input.metricCountsByWindowSeconds,
    assumptions: input.assumptions,
    telemetrySpanSeconds: input.telemetrySpanSeconds,
    tiers: input.tiers,
  });

  const budget = calculateErrorBudget({
    serviceId: input.serviceId,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    objective: input.objective,
    windowDays: input.windowDays,
    exclusionRules: input.exclusionRules,
    observations: input.observations,
    source: input.source,
    metricCounts: input.metricCounts,
    assumptions: input.assumptions,
    telemetrySpanSeconds: input.telemetrySpanSeconds,
  });

  /** @type {AnomalySignal[]} */
  const signals = [];

  if (!sli.userVisibleSli) {
    signals.push({
      code: 'OFF_EDGE_SKIPPED',
      severity: 'INFO',
      message: 'User-visible SLI anomaly detection skipped for off-edge service',
    });
  }

  if (sli.userVisibleSli && sli.eligibleCount === 0) {
    signals.push({
      code: 'ZERO_ELIGIBLE',
      severity: 'WARNING',
      message: 'No eligible observations after exclusions',
    });
  }

  if (sli.sli != null && sli.sli < input.objective) {
    signals.push({
      code: 'SLI_BELOW_OBJECTIVE',
      severity: 'WARNING',
      message: `SLI ${(sli.sli * 100).toFixed(4)}% is below objective ${(input.objective * 100).toFixed(4)}%`,
      details: { sli: sli.sli, objective: input.objective },
    });
  }

  for (const tier of burn.tiers) {
    if (tier.decision === 'FIRED') {
      signals.push({
        code: `BURN_TIER_${tier.tier}_FIRED`,
        severity: tier.tier <= 2 ? 'CRITICAL' : 'WARNING',
        message: tier.reason,
        details: {
          tier: tier.tier,
          threshold: tier.threshold,
          longBurn: tier.longWindow?.burnRate ?? null,
          shortBurn: tier.shortWindow?.burnRate ?? null,
        },
      });
    }
  }

  if (
    budget.basis !== 'INSUFFICIENT_DATA' &&
    budget.consumedPercent != null &&
    budget.consumedPercent >= 100
  ) {
    signals.push({
      code: 'ERROR_BUDGET_EXHAUSTED',
      severity: 'CRITICAL',
      message: `Error budget consumed ${budget.consumedPercent.toFixed(2)}%`,
      details: {
        consumedFailures: budget.consumedFailures,
        allowedFailures: budget.allowedFailures,
      },
    });
  }

  const anomalyDetected = signals.some(
    (s) => s.severity === 'WARNING' || s.severity === 'CRITICAL',
  );

  // ZERO_ELIGIBLE / OFF_EDGE_SKIPPED are data-quality facts (all traffic excluded or the
  // service is off-edge); they are not user-visible failures and must not open incidents.
  const failureSignal = signals.some(
    (s) =>
      s.code === 'SLI_BELOW_OBJECTIVE' ||
      s.code === 'ERROR_BUDGET_EXHAUSTED' ||
      /^BURN_TIER_\d+_FIRED$/.test(s.code),
  );
  const minEligible = Math.max(1, input.minEligibleRequests ?? 1);
  const enoughEligible = sli.eligibleCount >= minEligible;
  const incidentWorthy = sli.userVisibleSli && failureSignal && enoughEligible;

  /** @type {string|null} */
  let notWorthyReason = null;
  if (!incidentWorthy) {
    if (!sli.userVisibleSli) notWorthyReason = 'OFF_EDGE_SERVICE';
    else if (sli.eligibleCount === 0 && sli.observedCount > 0) notWorthyReason = 'ALL_TRAFFIC_EXCLUDED';
    else if (sli.eligibleCount === 0) notWorthyReason = 'NO_ELIGIBLE_TRAFFIC';
    else if (failureSignal && !enoughEligible) notWorthyReason = 'BELOW_MIN_ELIGIBLE_REQUESTS';
    else notWorthyReason = 'WITHIN_OBJECTIVE';
  }

  return {
    serviceId: input.serviceId,
    anomalyDetected,
    incidentWorthy,
    notWorthyReason,
    signals,
    sli,
    burn,
    budget,
  };
}
