/**
 * Simple circuit breaker for external telemetry integrations.
 */
export function createCircuitBreaker(options = {}) {
  const failureThreshold = options.failureThreshold ?? 3;
  const resetMs = options.resetMs ?? 30_000;
  let failures = 0;
  let openedAt = 0;
  /** @type {'closed'|'open'|'half-open'} */
  let state = 'closed';

  return {
    getState() {
      return state;
    },
    /**
     * @template T
     * @param {() => Promise<T>} work
     * @returns {Promise<T>}
     */
    async exec(work) {
      const now = Date.now();
      if (state === 'open') {
        if (now - openedAt < resetMs) {
          const error = new Error('Circuit open');
          /** @type {any} */ (error).code = 'CIRCUIT_OPEN';
          throw error;
        }
        state = 'half-open';
      }

      try {
        const result = await work();
        failures = 0;
        state = 'closed';
        return result;
      } catch (error) {
        failures += 1;
        if (failures >= failureThreshold || state === 'half-open') {
          state = 'open';
          openedAt = now;
        }
        throw error;
      }
    },
  };
}
