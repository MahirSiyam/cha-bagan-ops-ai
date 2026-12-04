import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * Map PostgreSQL errors to domain conflicts where appropriate.
 * @param {unknown} error
 * @returns {never}
 */
export function mapPgError(error) {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = /** @type {{ code?: string, constraint?: string, detail?: string, message?: string }} */ (
      error
    ).code;
    if (code === '23505') {
      const constraint =
        /** @type {{ constraint?: string }} */ (error).constraint ?? 'unique';
      throw new ConflictError(`Unique constraint violated: ${constraint}`);
    }
  }
  throw error;
}

/**
 * @template T
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function withPgErrorMapping(work) {
  try {
    return await work();
  } catch (error) {
    mapPgError(error);
  }
}
