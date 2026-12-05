/**
 * Pure telemetry quality / collection-health policies (R7).
 * No I/O — unit-testable with a Clock-provided nowIso.
 */

/** @typedef {'HEALTHY'|'DEGRADED'|'UNAVAILABLE'|'RECOVERING'} SourceStatus */
/** @typedef {'NORMAL'|'DEGRADED'|'RECOVERING'} PlatformCollectionState */

/**
 * @typedef {object} SourceFreshness
 * @property {string} source
 * @property {string|null} lastSuccessAt
 * @property {boolean} available
 * @property {number|null} lagMs
 * @property {string|null} lastError
 */

/**
 * @typedef {object} QualityFinding
 * @property {string} code
 * @property {'INFO'|'WARN'|'ERROR'} severity
 * @property {string} message
 * @property {string|null} [serviceId]
 * @property {Record<string, unknown>} [details]
 */

const DEFAULT_FRESHNESS_MS = 90_000;
const DEFAULT_RECOVERING_MS = 120_000;

/**
 * @param {SourceFreshness} source
 * @param {string} nowIso
 * @param {{ freshnessMs?: number }} [opts]
 * @returns {SourceStatus}
 */
export function classifySourceStatus(source, nowIso, opts = {}) {
  const freshnessMs = opts.freshnessMs ?? DEFAULT_FRESHNESS_MS;
  if (!source.available) return 'UNAVAILABLE';
  if (!source.lastSuccessAt) return 'DEGRADED';
  const age = Date.parse(nowIso) - Date.parse(source.lastSuccessAt);
  if (Number.isNaN(age)) return 'DEGRADED';
  if (age > freshnessMs) return 'DEGRADED';
  if (source.lastError) return 'DEGRADED';
  return 'HEALTHY';
}

/**
 * Collector health endpoint alone is never enough — backends must also be fresh.
 * @param {{
 *   collector: SourceStatus,
 *   prometheus: SourceStatus,
 *   loki: SourceStatus,
 *   tempo: SourceStatus,
 *   recoveringSince?: string|null,
 *   nowIso: string,
 *   recoveringWindowMs?: number,
 * }} input
 * @returns {{ state: PlatformCollectionState, reasons: string[] }}
 */
export function classifyPlatformCollectionState(input) {
  const reasons = [];
  const statuses = [
    ['COLLECTOR', input.collector],
    ['PROMETHEUS', input.prometheus],
    ['LOKI', input.loki],
    ['TEMPO', input.tempo],
  ];

  for (const [name, status] of statuses) {
    if (status === 'UNAVAILABLE') reasons.push(`${name}_UNAVAILABLE`);
    else if (status === 'DEGRADED') reasons.push(`${name}_DEGRADED`);
  }

  if (reasons.some((r) => r.endsWith('_UNAVAILABLE'))) {
    return { state: 'DEGRADED', reasons };
  }

  if (input.recoveringSince) {
    const windowMs = input.recoveringWindowMs ?? DEFAULT_RECOVERING_MS;
    const elapsed = Date.parse(input.nowIso) - Date.parse(input.recoveringSince);
    if (!Number.isNaN(elapsed) && elapsed < windowMs) {
      return { state: 'RECOVERING', reasons: [...reasons, 'POST_OUTAGE_WINDOW'] };
    }
  }

  if (reasons.length > 0) return { state: 'DEGRADED', reasons };
  return { state: 'NORMAL', reasons: [] };
}

/**
 * Whether new attribution / remediation verification may proceed.
 * @param {PlatformCollectionState} state
 * @param {{ requireTraces?: boolean }} [opts]
 */
export function allowsAttribution(state, opts = {}) {
  if (state === 'DEGRADED') return false;
  if (state === 'RECOVERING' && opts.requireTraces) return false;
  return state === 'NORMAL';
}

/**
 * @param {{
 *   expectedExemplars?: boolean,
 *   hasExemplar?: boolean,
 *   metricName?: string,
 * }} input
 * @returns {QualityFinding|null}
 */
export function assessMissingExemplar(input) {
  if (!input.expectedExemplars) return null;
  if (input.hasExemplar) return null;
  return {
    code: 'MISSING_EXEMPLAR',
    severity: 'WARN',
    message: `Metric ${input.metricName ?? 'unknown'} is expected to carry exemplars but none were present`,
    details: { metricName: input.metricName ?? null },
  };
}

/**
 * @param {{
 *   expectedSpanCount?: number|null,
 *   observedSpanCount: number,
 *   harnessAdvertised?: boolean,
 *   collectorSignalsMatch?: boolean,
 * }} input
 * @returns {QualityFinding|null}
 */
export function assessSplitSamplerSuspicion(input) {
  if (!input.harnessAdvertised || input.expectedSpanCount == null) return null;
  if (input.observedSpanCount >= input.expectedSpanCount) return null;
  if (!input.collectorSignalsMatch) {
    return {
      code: 'INCOMPLETE_TRACE',
      severity: 'WARN',
      message: 'Trace is incomplete; sampler fault not confirmed without Collector signals',
      details: {
        expectedSpanCount: input.expectedSpanCount,
        observedSpanCount: input.observedSpanCount,
      },
    };
  }
  return {
    code: 'SPLIT_SAMPLER_SUSPECTED',
    severity: 'ERROR',
    message:
      'Incomplete synthetic trace with matching Collector signals — suspect non-affine tail sampling',
    details: {
      expectedSpanCount: input.expectedSpanCount,
      observedSpanCount: input.observedSpanCount,
    },
  };
}

/**
 * @param {import('./observation-identity.js').assessTraceContext extends Function ? never : any} _unused
 * @param {{ issues: string[], disconnected?: boolean, serviceId?: string|null }} context
 * @returns {QualityFinding|null}
 */
export function assessBrokenTraceparent(context) {
  if (!context.issues?.length) return null;
  return {
    code: 'BROKEN_TRACEPARENT',
    severity: 'WARN',
    message: `Invalid or missing W3C trace context (${context.issues.join(',')})`,
    serviceId: context.serviceId ?? null,
    details: { issues: context.issues, disconnected: Boolean(context.disconnected) },
  };
}

/**
 * @param {{ from: string, to: string, source: string, reason?: string }} gap
 * @returns {QualityFinding}
 */
export function findingForTelemetryGap(gap) {
  return {
    code: 'TELEMETRY_GAP',
    severity: 'WARN',
    message: `Permanently missing telemetry for ${gap.source} between ${gap.from} and ${gap.to}`,
    details: { ...gap },
  };
}
