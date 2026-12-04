import { createFallbackReasoning } from './fallback-reasoning.adapter.js';
import { createLlmReasoningAdapter } from './llm-reasoning.adapter.js';
import { createResilientReasoning } from './resilient-reasoning.adapter.js';
import { createStubReasoning } from './stub-reasoning.js';

/**
 * Composition helper — select LLM + resilient wrapper or stub.
 *
 * @param {{
 *   apiKey?: string,
 *   modelName?: string,
 *   timeoutMs?: number,
 *   failureThreshold?: number,
 *   resetMs?: number,
 *   fetchImpl?: typeof fetch,
 * }} [config]
 * @returns {import('../../application/ports/out/reasoning.js').Reasoning}
 */
export function createReasoning(config = {}) {
  const fallback = createFallbackReasoning();

  if (!config.apiKey || !config.modelName) {
    return createStubReasoning();
  }

  const primary = createLlmReasoningAdapter({
    apiKey: config.apiKey,
    modelName: config.modelName,
    timeoutMs: config.timeoutMs,
    fetchImpl: config.fetchImpl,
  });

  return createResilientReasoning({
    primary,
    fallback,
    failureThreshold: config.failureThreshold,
    resetMs: config.resetMs,
  });
}
