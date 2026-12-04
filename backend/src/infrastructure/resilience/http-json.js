import { createCircuitBreaker } from './circuit-breaker.js';
import { createRetryBudget } from './retry-budget.js';
import { createBulkhead } from './bulkhead.js';

/**
 * @param {{
 *   timeoutMs?: number,
 *   retryMax?: number,
 *   maxConcurrent?: number,
 *   circuit?: ReturnType<typeof createCircuitBreaker>,
 *   bulkhead?: ReturnType<typeof createBulkhead>,
 * }} [options]
 */
export function createHttpJsonClient(options = {}) {
  const timeoutMs = options.timeoutMs ?? 3000;
  const retry = createRetryBudget({ maxAttempts: options.retryMax ?? 2 });
  const circuit = options.circuit ?? createCircuitBreaker();
  const bulkhead =
    options.bulkhead ??
    createBulkhead({
      maxConcurrent: options.maxConcurrent ?? 8,
      name: 'http-json',
    });

  return {
    /**
     * @param {string} url
     * @param {RequestInit} [init]
     */
    async getJson(url, init = {}) {
      return bulkhead.exec(() =>
        circuit.exec(() =>
          retry.run(async () => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
              const response = await fetch(url, {
                ...init,
                method: init.method ?? 'GET',
                signal: controller.signal,
                headers: {
                  Accept: 'application/json',
                  ...(init.headers ?? {}),
                },
              });
              if (!response.ok) {
                throw new Error(`HTTP ${response.status} for ${url}`);
              }
              return response.json();
            } finally {
              clearTimeout(timer);
            }
          }),
        ),
      );
    },
  };
}
