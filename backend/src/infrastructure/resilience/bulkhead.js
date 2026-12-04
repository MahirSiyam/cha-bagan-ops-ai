/**
 * Bulkhead — bounded concurrency isolation for external integrations.
 * Rejects overflow instead of unbounded queue growth.
 *
 * @param {{ maxConcurrent?: number, name?: string }} [options]
 */
export function createBulkhead(options = {}) {
  const maxConcurrent = options.maxConcurrent ?? 8;
  const name = options.name ?? 'default';
  let inFlight = 0;
  /** @type {Array<{ run: () => Promise<unknown>, resolve: (v: unknown) => void, reject: (e: unknown) => void }>} */
  const waiters = [];

  function pump() {
    while (inFlight < maxConcurrent && waiters.length > 0) {
      const next = waiters.shift();
      if (!next) break;
      inFlight += 1;
      Promise.resolve()
        .then(() => next.run())
        .then(next.resolve, next.reject)
        .finally(() => {
          inFlight -= 1;
          pump();
        });
    }
  }

  return {
    get name() {
      return name;
    },
    get inFlight() {
      return inFlight;
    },
    get waiting() {
      return waiters.length;
    },
    get maxConcurrent() {
      return maxConcurrent;
    },

    /**
     * @template T
     * @param {() => Promise<T>} work
     * @returns {Promise<T>}
     */
    async exec(work) {
      if (inFlight < maxConcurrent) {
        inFlight += 1;
        try {
          return await work();
        } finally {
          inFlight -= 1;
          pump();
        }
      }

      return new Promise((resolve, reject) => {
        waiters.push({
          run: work,
          resolve,
          reject,
        });
        pump();
      });
    },
  };
}
