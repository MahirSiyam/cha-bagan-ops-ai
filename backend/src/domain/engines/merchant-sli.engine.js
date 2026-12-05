import { DomainError } from '../errors/domain-error.js';
import { evaluateSli } from './sli.engine.js';
import { evaluateLatencySli } from './latency-sli.engine.js';

/**
 * Per-merchant reliability evaluation (R8).
 * Aggregate availability must use request-weighted counts — never an unweighted
 * average of merchant SLIs.
 *
 * @typedef {object} MerchantObservation
 * @property {string} merchantId
 * @property {string} serviceId
 * @property {string} route
 * @property {string} outcome
 * @property {number|null|undefined} [latencyMs]
 * @property {boolean} [isCanary]
 * @property {boolean} [meshRejected]
 * @property {boolean} [onEdgePath]
 * @property {number} [attemptNumber]
 * @property {string} [observedAt]
 * @property {string} [observationKey]
 * @property {string|null} [requestKey]
 */

/**
 * @param {{
 *   serviceId: string,
 *   observations: MerchantObservation[],
 *   objective: number,
 *   exclusionRules?: string[],
 *   windowStart: string,
 *   windowEnd: string,
 *   latencyThresholdMs?: number,
 *   latencyObjective?: number,
 *   minEligibleRequests?: number,
 * }} input
 */
export function evaluateMerchantSlis(input) {
  if (!input?.serviceId) {
    throw new DomainError('serviceId is required', { code: 'INVALID_MERCHANT_SLI' });
  }

  /** @type {Map<string, MerchantObservation[]>} */
  const byMerchant = new Map();
  for (const obs of input.observations ?? []) {
    const merchantId = String(obs.merchantId ?? '').trim();
    if (!merchantId) continue;
    const list = byMerchant.get(merchantId) ?? [];
    list.push(obs);
    byMerchant.set(merchantId, list);
  }

  const minEligible = input.minEligibleRequests ?? 1;
  /** @type {any[]} */
  const merchants = [];

  let aggregateEligible = 0;
  let aggregateSuccess = 0;
  let aggregateFailure = 0;

  for (const [merchantId, rows] of [...byMerchant.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const mapped = rows.map((r, idx) => ({
      observationKey: r.observationKey ?? `${merchantId}:${idx}`,
      requestKey: r.requestKey ?? null,
      serviceId: r.serviceId ?? input.serviceId,
      route: r.route ?? '/',
      outcome: String(r.outcome ?? 'UNKNOWN').toUpperCase(),
      attemptNumber: r.attemptNumber ?? 1,
      isCanary: Boolean(r.isCanary),
      meshRejected: Boolean(r.meshRejected),
      onEdgePath: r.onEdgePath ?? true,
      observedAt: r.observedAt ?? input.windowEnd,
      latencyMs: r.latencyMs ?? null,
    }));

    const availability = evaluateSli({
      serviceId: input.serviceId,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      objective: input.objective,
      exclusionRules: input.exclusionRules ?? [
        'ACTIVE_CANARY',
        'MESH_LOCAL_REJECTION',
        'DUPLICATE_RETRY',
        'OFF_EDGE_PATH',
      ],
      source: 'REQUESTS',
      observations: mapped,
    });

    const latency =
      input.latencyThresholdMs != null && input.latencyObjective != null
        ? evaluateLatencySli({
            serviceId: input.serviceId,
            windowStart: input.windowStart,
            windowEnd: input.windowEnd,
            thresholdMs: input.latencyThresholdMs,
            objective: input.latencyObjective,
            observations: mapped.map((o) => ({
              latencyMs: o.latencyMs,
              outcome: o.outcome,
              excluded: false,
            })),
          })
        : null;

    const routes = [...new Set(mapped.map((r) => r.route))];
    const status =
      availability.eligibleCount < minEligible
        ? 'LOW_TRAFFIC'
        : availability.eligibleCount === 0
          ? 'NO_DATA'
          : availability.sli != null && availability.sli < input.objective
            ? 'BREACHED'
            : 'HEALTHY';

    aggregateEligible += availability.eligibleCount;
    aggregateSuccess += availability.successCount;
    aggregateFailure += availability.failureCount;

    merchants.push({
      merchantId,
      serviceId: input.serviceId,
      eligibleCount: availability.eligibleCount,
      successCount: availability.successCount,
      failureCount: availability.failureCount,
      availabilitySli: availability.sli,
      latencySli: latency?.sli ?? null,
      burnRate: availability.burnRate,
      status,
      affectedRoutes: routes,
      confidence:
        availability.coverage === 'COMPLETE' && availability.eligibleCount >= minEligible
          ? 'HIGH'
          : availability.eligibleCount > 0
            ? 'MEDIUM'
            : 'LOW',
      evaluation: availability,
      latency,
    });
  }

  const aggregateSli =
    aggregateEligible === 0 ? null : aggregateSuccess / aggregateEligible;

  return {
    serviceId: input.serviceId,
    windowStart: input.windowStart,
    windowEnd: input.windowEnd,
    merchants,
    aggregate: {
      eligibleCount: aggregateEligible,
      successCount: aggregateSuccess,
      failureCount: aggregateFailure,
      availabilitySli: aggregateSli,
      // Explicitly NOT an unweighted average of merchant SLIs.
      aggregation: 'REQUEST_WEIGHTED',
    },
  };
}
