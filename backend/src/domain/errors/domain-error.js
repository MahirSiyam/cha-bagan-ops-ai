/**
 * Base domain error — no infrastructure dependencies.
 */
export class DomainError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, cause?: unknown }} [options]
   */
  constructor(message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'DomainError';
    this.code = options.code ?? 'DOMAIN_ERROR';
  }
}
