/**
 * Bounded retry with fixed budget (no unbounded backoff storms).
 * @param {{ maxAttempts?: number, delayMs?: number }} [options]
 */
export function createRetryBudget(options = {}) {
  // At least one attempt — retryMax:0 must not throw undefined with zero work.
  const maxAttempts = Math.max(1, options.maxAttempts ?? 2);
  const delayMs = options.delayMs ?? 50;

  return {
    /**
     * @template T
     * @param {() => Promise<T>} work
     * @returns {Promise<T>}
     */
    async run(work) {
      let attempt = 0;
      /** @type {unknown} */
      let lastError;
      while (attempt < maxAttempts) {
        attempt += 1;
        try {
          return await work();
        } catch (error) {
          lastError = error;
          if (attempt >= maxAttempts) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
      throw lastError;
    },
  };
}
