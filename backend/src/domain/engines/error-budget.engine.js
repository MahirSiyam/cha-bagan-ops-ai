import { DomainError } from '../errors/domain-error.js';
import {
  DEFAULT_BUDGET_WINDOW_DAYS,
  DEFAULT_OBJECTIVE,
} from '../value-objects/service-topology.js';
import { evaluateSli } from './sli.engine.js';

/**
 * @typedef {object} ErrorBudgetEngineInput
 * @property {string} serviceId
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {number} [objective]
 * @property {number} [windowDays]
 * @property {string[]} exclusionRules
 * @property {import('../policies/exclusion-specifications.js').ObservationLike[]} [observations]
 * @property {'REQUESTS'|'METRICS'} [source]
 * @property {import('./sli.engine.js').MetricWindowCounts} [metricCounts]
 * @property {Record<string, unknown>} [assumptions]
 * @property {number} [telemetrySpanSeconds]
 *
 * @typedef {object} ErrorBudgetEngineResult
 * @property {string} serviceId
 * @property {'MEASURED'|'ESTIMATED'|'INSUFFICIENT_DATA'} basis
 * @property {number|null} eligibleRequests
 * @property {number|null} allowedFailures
 * @property {number|null} consumedFailures
 * @property {number|null} remainingFailures
 * @property {number|null} consumedPercent
 * @property {number} objective
 * @property {number} windowDays
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {Record<string, unknown>} assumptions
 * @property {string} reason
 */

/**
 * Error budget over a configurable window (default 30d, objective 99.9%).
 * allowed_failures = eligible * (1 - objective)
 * remaining = allowed - consumed
 * Never fabricates 30-day history; ESTIMATED only with documented simulation assumption.
 *
 * @param {ErrorBudgetEngineInput} input
 * @returns {ErrorBudgetEngineResult}
 */
export function calculateErrorBudget(input) {
  const objective = input.objective ?? DEFAULT_OBJECTIVE;
  const windowDays = input.windowDays ?? DEFAULT_BUDGET_WINDOW_DAYS;
  if (!(objective > 0 && objective < 1)) {
    throw new DomainError('objective must be in (0,1)', {
      code: 'INVALID_BUDGET_INPUT',
    });
  }

  const requiredSeconds = windowDays * 24 * 3600;
  const coverageSeconds = resolveCoverageSeconds(input);
  const simulate = Boolean(
    input.assumptions?.simulateMissingHistory === true ||
      input.assumptions?.simulation === true,
  );

  const sli = evaluateSli({
    serviceId: input.serviceId,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    objective,
    exclusionRules: input.exclusionRules ?? [],
    source: input.source,
    observations: input.observations,
    metricCounts: input.metricCounts,
    assumptions: input.assumptions,
  });

  if (!sli.userVisibleSli) {
    return {
      serviceId: input.serviceId,
      basis: 'INSUFFICIENT_DATA',
      eligibleRequests: null,
      allowedFailures: null,
      consumedFailures: null,
      remainingFailures: null,
      consumedPercent: null,
      objective,
      windowDays,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      assumptions: { ...(input.assumptions ?? {}) },
      reason: 'Off-edge service: user-visible error budget not computed',
    };
  }

  if (sli.eligibleCount === 0) {
    return {
      serviceId: input.serviceId,
      basis: 'INSUFFICIENT_DATA',
      eligibleRequests: 0,
      allowedFailures: null,
      consumedFailures: 0,
      remainingFailures: null,
      consumedPercent: null,
      objective,
      windowDays,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      assumptions: { ...(input.assumptions ?? {}) },
      reason: 'Zero eligible requests',
    };
  }

  if (coverageSeconds < requiredSeconds && !simulate) {
    return {
      serviceId: input.serviceId,
      basis: 'INSUFFICIENT_DATA',
      eligibleRequests: sli.eligibleCount,
      allowedFailures: null,
      consumedFailures: sli.failureCount,
      remainingFailures: null,
      consumedPercent: null,
      objective,
      windowDays,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      assumptions: {
        ...(input.assumptions ?? {}),
        availableCoverageSeconds: coverageSeconds,
        requiredCoverageSeconds: requiredSeconds,
      },
      reason: `Available telemetry (${coverageSeconds}s) does not cover ${windowDays}-day budget window; not fabricating history`,
    };
  }

  const eligibleRequests = sli.eligibleCount;
  const allowedFailures = eligibleRequests * (1 - objective);
  const consumedFailures = sli.failureCount;
  const remainingFailures = allowedFailures - consumedFailures;
  const consumedPercent =
    allowedFailures === 0 ? null : (consumedFailures / allowedFailures) * 100;

  const basis =
    coverageSeconds >= requiredSeconds
      ? 'MEASURED'
      : 'ESTIMATED';

  return {
    serviceId: input.serviceId,
    basis,
    eligibleRequests,
    allowedFailures,
    consumedFailures,
    remainingFailures,
    consumedPercent,
    objective,
    windowDays,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    assumptions: {
      ...(input.assumptions ?? {}),
      ...(basis === 'ESTIMATED'
        ? {
            note: 'Budget computed under documented simulation assumption; telemetry did not cover full window',
            availableCoverageSeconds: coverageSeconds,
            requiredCoverageSeconds: requiredSeconds,
          }
        : {}),
    },
    reason:
      basis === 'MEASURED'
        ? 'Full budget window covered by telemetry'
        : 'Estimated under documented simulation assumption',
  };
}

/**
 * @param {ErrorBudgetEngineInput} input
 */
function resolveCoverageSeconds(input) {
  if (Number.isFinite(input.telemetrySpanSeconds)) {
    return /** @type {number} */ (input.telemetrySpanSeconds);
  }
  const start = Date.parse(input.windowStart);
  const end = Date.parse(input.windowEnd);
  if (!Number.isNaN(start) && !Number.isNaN(end) && end > start) {
    const observations = input.observations ?? [];
    if (observations.length > 0) {
      const times = observations
        .map((o) =>
          Date.parse(
            /** @type {any} */ (o).observedAt ?? /** @type {any} */ (o).observed_at,
          ),
        )
        .filter((t) => !Number.isNaN(t));
      if (times.length > 0) {
        return Math.max(0, (Math.max(...times) - Math.min(...times)) / 1000);
      }
    }
    return (end - start) / 1000;
  }
  return 0;
}
