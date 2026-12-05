/**
 * Configurable low-traffic guard (R8).
 * Defaults are documented product choices — not claimed as official challenge thresholds.
 *
 * Defaults:
 * - minEligibleRequestsPerWindow: 20
 * - longerWindowSeconds: 3600 (re-evaluate / hold ordinary burn on the 1h window)
 */

/** @typedef {'ALLOW'|'HOLD_BURN'|'LOW_TRAFFIC'} LowTrafficDecision */

/**
 * @param {{
 *   eligibleCount: number,
 *   failureCount?: number,
 *   errorRate?: number|null,
 *   minEligibleRequests?: number,
 *   longerWindowSeconds?: number,
 * }} input
 */
export function applyLowTrafficGuard(input) {
  const minEligible = input.minEligibleRequests ?? 20;
  const longerWindowSeconds = input.longerWindowSeconds ?? 3600;
  const eligibleCount = Number(input.eligibleCount ?? 0);
  const failureCount = Number(input.failureCount ?? 0);
  const errorRate =
    input.errorRate != null
      ? input.errorRate
      : eligibleCount > 0
        ? failureCount / eligibleCount
        : null;

  if (eligibleCount >= minEligible) {
    return {
      decision: /** @type {LowTrafficDecision} */ ('ALLOW'),
      label: null,
      eligibleCount,
      failureCount,
      errorRate,
      minEligibleRequests: minEligible,
      longerWindowSeconds,
      reason: null,
      holdOrdinaryBurn: false,
      preserveEvidence: true,
    };
  }

  // Isolated complete failure remains visible even under low traffic.
  const completeFailure = eligibleCount > 0 && failureCount === eligibleCount;

  return {
    decision: /** @type {LowTrafficDecision} */ ('LOW_TRAFFIC'),
    label: 'LOW_TRAFFIC',
    eligibleCount,
    failureCount,
    errorRate,
    minEligibleRequests: minEligible,
    longerWindowSeconds,
    reason: completeFailure
      ? `Only ${eligibleCount} eligible requests (min ${minEligible}); ordinary burn held, but complete failure remains visible for review / longer-window policy (${longerWindowSeconds}s)`
      : `Only ${eligibleCount} eligible requests in window (min ${minEligible}); ordinary burn alert held. Apply longer-window policy (${longerWindowSeconds}s)`,
    holdOrdinaryBurn: true,
    preserveEvidence: true,
    completeFailureVisible: completeFailure,
  };
}

export const LOW_TRAFFIC_DEFAULTS = Object.freeze({
  minEligibleRequestsPerWindow: 20,
  longerWindowSeconds: 3600,
  documentation:
    'Product defaults for R8 low-traffic guard. Not an official challenge-mandated threshold.',
});
