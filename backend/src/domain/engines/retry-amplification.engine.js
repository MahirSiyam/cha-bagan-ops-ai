import { DomainError } from '../errors/domain-error.js';

/**
 * Retry / load amplification arithmetic (pure).
 *
 * Load amplification = Total attempts / (Total attempts - Retry attempts)
 * Attempts per failed request is kept distinct from overall load amplification.
 *
 * @typedef {object} AttemptObservation
 * @property {string} [requestKey]
 * @property {number} [attemptNumber]
 * @property {string} [outcome] SUCCESS|FAILURE|...
 * @property {boolean} [onEdgePath]
 * @property {boolean} [meshRejected]
 * @property {boolean} [isCanary]
 * @property {string} [serviceId]
 * @property {string} [route]
 * @property {string} [pod]
 * @property {string} [journey]
 *
 * @typedef {object} RetryAmplificationResult
 * @property {number} originalRequests
 * @property {number} retryAttempts
 * @property {number} totalAttempts
 * @property {number} failedAttempts
 * @property {number} userFailedRequests
 * @property {number|null} internalAttemptErrorRate
 * @property {number|null} userVisibleErrorRate
 * @property {number|null} attemptsPerFailedRequest
 * @property {number} loadAmplification
 * @property {object} basis
 */

/**
 * @param {{ observations: AttemptObservation[] }} input
 * @returns {RetryAmplificationResult}
 */
export function calculateRetryAmplification(input) {
  const observations = input.observations ?? [];
  if (!Array.isArray(observations)) {
    throw new DomainError('observations must be an array', {
      code: 'INVALID_RETRY_INPUT',
    });
  }

  const totalAttempts = observations.length;

  let retryAttempts = 0;
  let failedAttempts = 0;
  /** @type {Map<string, { failed: boolean, edge: boolean, attempts: number }>} */
  const byRequest = new Map();

  for (const obs of observations) {
    const attemptNumber = Number(obs.attemptNumber ?? 1);
    const isRetry = attemptNumber > 1;
    if (isRetry) retryAttempts += 1;

    const failed = isFailedOutcome(obs);
    if (failed) failedAttempts += 1;

    const key =
      obs.requestKey != null && String(obs.requestKey).length > 0
        ? String(obs.requestKey)
        : `__anon:${obs.serviceId ?? 'unknown'}:${totalAttempts}:${byRequest.size}`;

    const existing = byRequest.get(key) ?? {
      failed: false,
      edge: Boolean(obs.onEdgePath),
      attempts: 0,
    };
    existing.attempts += 1;
    existing.edge = existing.edge || Boolean(obs.onEdgePath);
    // User-visible failure: any failed attempt on an edge-path request identity.
    if (failed && (obs.onEdgePath || existing.edge)) {
      existing.failed = true;
      existing.edge = true;
    }
    byRequest.set(key, existing);
  }

  // Original requests = total - retries (first attempts), per corrected formula denominator.
  const originalRequests = totalAttempts - retryAttempts;

  let userFailedRequests = 0;
  let edgeOriginalRequests = 0;
  for (const entry of byRequest.values()) {
    if (entry.edge) {
      // Count one original per request key on edge path.
      edgeOriginalRequests += 1;
      if (entry.failed) userFailedRequests += 1;
    }
  }

  // Prefer counting originals via attempt_number===1 when request keys exist.
  const firstAttempts = observations.filter((o) => Number(o.attemptNumber ?? 1) === 1);
  if (firstAttempts.length > 0) {
    // Keep formula denominator aligned with total - retries.
  }

  const internalAttemptErrorRate =
    totalAttempts > 0 ? failedAttempts / totalAttempts : null;

  const userVisibleErrorRate =
    edgeOriginalRequests > 0 ? userFailedRequests / edgeOriginalRequests : null;

  const attemptsPerFailedRequest =
    userFailedRequests > 0 ? totalAttempts / userFailedRequests : null;

  const denominator = totalAttempts - retryAttempts;
  let loadAmplification = 1;
  if (denominator > 0) {
    loadAmplification = totalAttempts / denominator;
  } else if (totalAttempts > 0) {
    // Degenerate: all attempts marked retries — treat as max uncertainty amp = total.
    loadAmplification = totalAttempts;
  }

  if (loadAmplification < 1) {
    loadAmplification = 1;
  }

  return {
    originalRequests: Math.max(0, originalRequests),
    retryAttempts,
    totalAttempts,
    failedAttempts,
    userFailedRequests,
    internalAttemptErrorRate,
    userVisibleErrorRate,
    attemptsPerFailedRequest,
    loadAmplification,
    basis: {
      formula: 'load_amplification = total_attempts / (total_attempts - retry_attempts)',
      edgeOriginalRequests,
      distinctRequestKeys: byRequest.size,
      notes: [
        'attempts_per_failed_request is distinct from load_amplification',
        'user_visible_error_rate uses edge-path request identities',
      ],
    },
  };
}

/**
 * @param {AttemptObservation} obs
 */
function isFailedOutcome(obs) {
  if (obs.meshRejected) return true;
  const outcome = String(obs.outcome ?? '').toUpperCase();
  return outcome === 'FAILURE' || outcome === 'ERROR' || outcome === 'FAILED';
}
