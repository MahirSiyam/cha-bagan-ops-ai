import { createCircuitBreaker } from '../resilience/circuit-breaker.js';

/**
 * Bounds LLM calls with timeout (adapter-level), circuit breaker, and deterministic fallback.
 * Never writes incident state.
 *
 * @param {{
 *   primary: import('../../application/ports/out/reasoning.js').Reasoning,
 *   fallback: import('../../application/ports/out/reasoning.js').Reasoning,
 *   failureThreshold?: number,
 *   resetMs?: number,
 * }} options
 * @returns {import('../../application/ports/out/reasoning.js').Reasoning}
 */
export function createResilientReasoning(options) {
  const breaker = createCircuitBreaker({
    failureThreshold: options.failureThreshold ?? 3,
    resetMs: options.resetMs ?? 30_000,
  });

  return {
    async propose(request) {
      try {
        return await breaker.exec(() => options.primary.propose(request));
      } catch {
        return options.fallback.propose(request);
      }
    },

    async investigate(request) {
      try {
        const result = await breaker.exec(() =>
          options.primary.investigate(request),
        );
        // Provider / structural failures still return a proposal; escalate to fallback
        // only on hard transport/circuit failures. Soft NEEDS_REVIEW stays.
        if (result.validationOutcome === 'provider_error' && result.error) {
          const fallbackResult = await options.fallback.investigate(request);
          return {
            ...fallbackResult,
            error: result.error,
            modelInfo: {
              ...fallbackResult.modelInfo,
              primaryError: result.error,
              primaryModel: result.modelInfo,
            },
          };
        }
        return result;
      } catch (error) {
        const fallbackResult = await options.fallback.investigate(request);
        return {
          ...fallbackResult,
          error: error instanceof Error ? error.message : String(error),
          modelInfo: {
            ...fallbackResult.modelInfo,
            primaryError: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
  };
}
