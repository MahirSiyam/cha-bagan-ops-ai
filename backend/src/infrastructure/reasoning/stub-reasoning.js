import { createFallbackReasoning } from './fallback-reasoning.adapter.js';

/**
 * Stub / default reasoning when no LLM credentials are configured.
 * Delegates to deterministic fallback so investigate() is always available.
 *
 * @returns {import('../../application/ports/out/reasoning.js').Reasoning}
 */
export function createStubReasoning() {
  return createFallbackReasoning({ modelName: 'stub-reasoning' });
}
