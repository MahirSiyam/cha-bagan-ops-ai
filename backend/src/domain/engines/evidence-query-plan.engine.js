import { clampInvestigationWindow } from '../policies/evidence-query-budget.policy.js';

/**
 * Plan bounded telemetry queries for an investigation (R9). Pure.
 *
 * @typedef {object} PlannedQuery
 * @property {string} signalType
 * @property {string} adapterHint
 * @property {string} expression
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {string} serviceId
 * @property {string} [traceId]
 * @property {string} [requestId]
 * @property {number} priority
 * @property {string} rationale
 */

/**
 * @param {{
 *   serviceId: string,
 *   windowStart: string,
 *   windowEnd: string,
 *   routes?: string[],
 *   dependencyServiceIds?: string[],
 *   traceIds?: string[],
 *   requestIds?: string[],
 *   maxLookbackMs?: number,
 *   maxQueries?: number,
 *   metricNames?: {
 *     requests?: string,
 *     duration?: string,
 *   },
 * }} input
 * @returns {{ plans: PlannedQuery[], clampedWindow: { windowStart: string, windowEnd: string, clamped: boolean } }}
 */
export function planEvidenceQueries(input) {
  const maxLookbackMs = input.maxLookbackMs ?? 60 * 60_000;
  const maxQueries = input.maxQueries ?? 24;
  const clampedWindow = clampInvestigationWindow(
    input.windowStart,
    input.windowEnd,
    maxLookbackMs,
  );
  const { windowStart, windowEnd } = clampedWindow;
  const serviceId = input.serviceId;
  const requestsMetric = input.metricNames?.requests ?? 'http_requests_total';
  const durationMetric = input.metricNames?.duration ?? 'http_request_duration_seconds';

  /** @type {PlannedQuery[]} */
  const plans = [];

  const push = (plan) => {
    if (plans.length < maxQueries) plans.push(plan);
  };

  // Primary service metrics (scoped — not full scrape).
  push({
    signalType: 'METRIC',
    adapterHint: 'prometheus',
    expression: `${requestsMetric}{service="${serviceId}"}`,
    windowStart,
    windowEnd,
    serviceId,
    priority: 10,
    rationale: 'Request counters for affected service',
  });
  push({
    signalType: 'METRIC',
    adapterHint: 'prometheus',
    expression: `${durationMetric}_bucket{service="${serviceId}"}`,
    windowStart,
    windowEnd,
    serviceId,
    priority: 20,
    rationale: 'Latency histogram buckets',
  });
  push({
    signalType: 'METRIC',
    adapterHint: 'prometheus',
    expression: `connection_pool_overflow_total{service="${serviceId}"}`,
    windowStart,
    windowEnd,
    serviceId,
    priority: 30,
    rationale: 'Connection-pool overflow',
  });
  push({
    signalType: 'METRIC',
    adapterHint: 'prometheus',
    expression: `pending_requests{service="${serviceId}"}`,
    windowStart,
    windowEnd,
    serviceId,
    priority: 31,
    rationale: 'Pending-request overflow',
  });

  // Logs for affected service (+ optional request/trace filters).
  const logFilters = [`service_name="${serviceId}"`];
  if (input.requestIds?.[0]) {
    logFilters.push(`request_id="${input.requestIds[0]}"`);
  }
  push({
    signalType: 'LOG',
    adapterHint: 'loki',
    expression: `{${logFilters.join(',')}}`,
    windowStart,
    windowEnd,
    serviceId,
    requestId: input.requestIds?.[0],
    priority: 40,
    rationale: 'Service logs in investigation window',
  });

  // Trace lookups — prefer explicit ids; do not invent.
  for (const traceId of input.traceIds ?? []) {
    push({
      signalType: 'TRACE',
      adapterHint: 'tempo',
      expression: `traceId=${traceId}`,
      windowStart,
      windowEnd,
      serviceId,
      traceId,
      priority: 50,
      rationale: 'Exact trace-id lookup',
    });
  }

  // Expand only to declared dependencies (budget permitting).
  for (const dep of input.dependencyServiceIds ?? []) {
    if (dep === serviceId) continue;
    push({
      signalType: 'METRIC',
      adapterHint: 'prometheus',
      expression: `${requestsMetric}{service="${dep}"}`,
      windowStart,
      windowEnd,
      serviceId: dep,
      priority: 60,
      rationale: `Dependency metrics for ${dep}`,
    });
    push({
      signalType: 'LOG',
      adapterHint: 'loki',
      expression: `{service_name="${dep}"}`,
      windowStart,
      windowEnd,
      serviceId: dep,
      priority: 70,
      rationale: `Dependency logs for ${dep}`,
    });
  }

  // Change / config signals via change-event port (expression is a locator).
  push({
    signalType: 'CHANGE',
    adapterHint: 'change-event',
    expression: `service=${serviceId}`,
    windowStart,
    windowEnd,
    serviceId,
    priority: 80,
    rationale: 'Configuration / deployment / git changes',
  });

  plans.sort((a, b) => a.priority - b.priority);
  return {
    plans: plans.slice(0, maxQueries),
    clampedWindow,
  };
}
