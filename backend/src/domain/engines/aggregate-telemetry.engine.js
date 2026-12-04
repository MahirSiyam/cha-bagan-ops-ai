import { createExclusionStrategy } from '../policies/exclusion-strategies.js';
import { classifyHttpStatus } from './http-status-classification.js';

/**
 * Aggregate (Prometheus-style) request evidence.
 *
 * An aggregate series is NOT a request: it is a count of requests that share the same
 * label set. This engine never creates request observations, request ids or trace ids.
 * It converts aggregate counts into the SLI engine's existing MetricWindowCounts using
 * the SAME exclusion specifications that the request path uses (no duplicated rules).
 *
 * @typedef {object} AggregateSeries
 * @property {number|null} status             HTTP status code label (null: label missing)
 * @property {string|null} route
 * @property {string|null} pod
 * @property {string|null} version
 * @property {boolean|null} canary            null: label missing
 * @property {boolean|null} meshRejected      null: label missing
 * @property {boolean|null} onEdgePath        null: label missing
 * @property {number|null} attempt            null: label missing
 * @property {number} requests                request count in the window (>= 0)
 *
 * @typedef {object} ServiceAggregate
 * @property {string} service
 * @property {string} from
 * @property {string} to
 * @property {number} windowSeconds
 * @property {AggregateSeries[]} series
 * @property {{ p95Seconds: number|null, p99Seconds: number|null }|null} [latency]
 * @property {string|null} [lastSampleAt]
 * @property {number} [counterResets]
 * @property {Record<string, string>} [queries]
 *
 * @typedef {'OK'|'NO_DATA'|'STALE'|'ZERO_TRAFFIC'|'INSUFFICIENT_CLASSIFICATION'} AggregateStatus
 *
 * @typedef {object} AggregateEvaluation
 * @property {AggregateStatus} status
 * @property {string[]} reasons
 * @property {import('./sli.engine.js').MetricWindowCounts|null} metricCounts
 * @property {{ requests: number, serverFailures: number, clientErrors: number, successes: number }} totals
 * @property {{ requests: number, serverFailures: number }} canary
 * @property {{ requests: number }} meshRejected
 * @property {Array<{ pod: string, version: string|null, requests: number, serverFailures: number, eligibleFailures: number }>} pods
 * @property {Record<string, number>} statusClasses
 * @property {{ p95Seconds: number|null, p99Seconds: number|null }|null} latency
 * @property {Record<string, unknown>} assumptions
 */

/** Rule → the attribute that must be observable to apply it safely. */
const RULE_REQUIRES = Object.freeze({
  ACTIVE_CANARY: 'canary',
  MESH_LOCAL_REJECTION: 'meshRejected',
  OFF_EDGE_PATH: 'onEdgePath',
});

/**
 * @param {ServiceAggregate} aggregate
 * @param {{ exclusionRules: string[], nowMs: number, staleMs: number }} options
 * @returns {AggregateEvaluation}
 */
export function evaluateAggregate(aggregate, options) {
  const specs = createExclusionStrategy(options.exclusionRules ?? []);
  const series = aggregate.series ?? [];
  const reasons = [];

  const empty = () => ({
    metricCounts: null,
    totals: { requests: 0, serverFailures: 0, clientErrors: 0, successes: 0 },
    canary: { requests: 0, serverFailures: 0 },
    meshRejected: { requests: 0 },
    pods: [],
    statusClasses: {},
    latency: aggregate.latency ?? null,
    assumptions: {},
  });

  if (series.length === 0) {
    return { status: 'NO_DATA', reasons: ['No request series returned for the window'], ...empty() };
  }

  const lastMs = aggregate.lastSampleAt ? Date.parse(aggregate.lastSampleAt) : NaN;
  if (!Number.isNaN(lastMs) && options.nowMs - lastMs > options.staleMs) {
    return {
      status: 'STALE',
      reasons: [
        `Newest sample is ${Math.round((options.nowMs - lastMs) / 1000)}s old (stale threshold ${Math.round(options.staleMs / 1000)}s)`,
      ],
      ...empty(),
    };
  }

  /** @type {Record<string, number>} */
  const statusClasses = {};
  const totals = { requests: 0, serverFailures: 0, clientErrors: 0, successes: 0 };
  const canary = { requests: 0, serverFailures: 0 };
  const meshRejected = { requests: 0 };
  /** @type {Map<string, { pod: string, version: string|null, requests: number, serverFailures: number, eligibleFailures: number }>} */
  const pods = new Map();
  /** @type {Record<string, number>} */
  const preExcludedByRule = Object.fromEntries(specs.map((s) => [s.ruleId, 0]));

  let observed = 0;
  let success = 0;
  let failure = 0;
  /** @type {Set<string>} */
  const unclassifiable = new Set();

  for (const s of series) {
    const count = Math.max(0, Math.round(Number(s.requests) || 0));
    if (count === 0) continue;

    const cls = classifyHttpStatus(s.status, { meshRejected: s.meshRejected === true });
    observed += count;
    totals.requests += count;
    statusClasses[cls.httpClass] = (statusClasses[cls.httpClass] ?? 0) + count;
    if (cls.serverFailure) totals.serverFailures += count;
    else if (cls.clientError) totals.clientErrors += count;
    else if (cls.outcome === 'SUCCESS') totals.successes += count;
    if (s.canary === true) {
      canary.requests += count;
      if (cls.serverFailure) canary.serverFailures += count;
    }
    if (s.meshRejected === true) meshRejected.requests += count;

    // A series we cannot classify safely must not silently count as good or bad.
    if (cls.outcome === 'UNKNOWN') {
      unclassifiable.add('status');
      continue;
    }
    const looksFailing = cls.serverFailure || cls.outcome === 'REJECTED';
    if (looksFailing) {
      for (const rule of specs.map((x) => x.ruleId)) {
        const needs = /** @type {Record<string, 'canary'|'meshRejected'|'onEdgePath'>} */ (RULE_REQUIRES)[rule];
        if (needs && s[needs] == null) unclassifiable.add(needs);
      }
    }

    const pseudo = {
      observationKey: 'aggregate',
      requestKey: s.attempt != null && s.attempt > 1 ? 'aggregate' : null,
      attemptNumber: s.attempt ?? 1,
      isCanary: s.canary === true,
      meshRejected: s.meshRejected === true,
      onEdgePath: s.onEdgePath !== false,
      outcome: cls.outcome,
      serviceId: aggregate.service,
    };
    const matched = specs.filter((spec) => spec.isSatisfiedBy(pseudo));
    for (const spec of matched) preExcludedByRule[spec.ruleId] += count;

    if (s.pod) {
      const key = `${s.pod}|${s.version ?? ''}`;
      const entry = pods.get(key) ?? {
        pod: s.pod, version: s.version ?? null, requests: 0, serverFailures: 0, eligibleFailures: 0,
      };
      entry.requests += count;
      if (cls.serverFailure) entry.serverFailures += count;
      if (cls.serverFailure && matched.length === 0) entry.eligibleFailures += count;
      pods.set(key, entry);
    }

    if (matched.length > 0) continue;
    if (cls.outcome === 'SUCCESS') success += count;
    else failure += count; // ERROR (UNKNOWN handled above; REJECTED is excluded by the mesh rule)
  }

  const assumptions = {
    countsAreIncreaseOverWindow: true,
    duplicateRetryObservable: series.some((s) => s.attempt != null),
    clientErrorsCountedAsGood: true,
  };
  if (!assumptions.duplicateRetryObservable && options.exclusionRules.includes('DUPLICATE_RETRY')) {
    reasons.push('DUPLICATE_RETRY cannot be evaluated from aggregates without an attempt label; no retries excluded');
  }

  const base = {
    totals, canary, meshRejected, statusClasses,
    pods: [...pods.values()].sort((a, b) => b.serverFailures - a.serverFailures),
    latency: aggregate.latency ?? null,
    assumptions,
  };

  if (totals.requests === 0) {
    return {
      status: 'ZERO_TRAFFIC',
      reasons: ['Zero requests in the window; nothing to evaluate'],
      metricCounts: null,
      ...base,
    };
  }

  if (unclassifiable.size > 0) {
    return {
      status: 'INSUFFICIENT_CLASSIFICATION',
      reasons: [
        `Failing traffic cannot be classified safely: label(s) missing: ${[...unclassifiable].join(', ')}`,
      ],
      metricCounts: null,
      ...base,
    };
  }

  return {
    status: 'OK',
    reasons,
    metricCounts: {
      observedCount: observed,
      successCount: success,
      failureCount: failure,
      preExcludedByRule,
    },
    ...base,
  };
}
