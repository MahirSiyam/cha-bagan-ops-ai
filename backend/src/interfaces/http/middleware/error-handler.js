import { DomainError } from '../../../domain/errors/domain-error.js';

/**
 * @param {unknown} error
 * @param {import('express').Request} _req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
export function errorHandler(error, _req, res, next) {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof DomainError) {
    const status =
      'httpStatus' in error && typeof error.httpStatus === 'number'
        ? error.httpStatus
        : 400;
    res.status(status).json({
      error: {
        code: error.code,
        message: error.message,
      },
    });
    return;
  }

  const status =
    typeof error === 'object' && error && 'status' in error
      ? Number(/** @type {{ status?: number }} */ (error).status) || 500
      : 500;

  const message =
    error instanceof Error ? error.message : 'Internal server error';

  const code =
    typeof error === 'object' && error && 'code' in error && error.code
      ? String(/** @type {{ code?: unknown }} */ (error).code)
      : status === 500
        ? 'INTERNAL_ERROR'
        : 'REQUEST_ERROR';

  res.status(status >= 400 && status < 600 ? status : 500).json({
    error: {
      code,
      // Surface real messages for operator-facing investigation failures (502) and 4xx.
      message:
        status === 500 ? 'Internal server error' : message,
    },
  });
}
