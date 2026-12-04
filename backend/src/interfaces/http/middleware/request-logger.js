import pinoHttp from 'pino-http';

/**
 * @param {import('pino').Logger} logger
 */
export function createRequestLogger(logger) {
  return pinoHttp({
    logger,
    autoLogging: {
      ignore: (req) => req.url === '/health/live',
    },
    customProps: (req) => ({
      requestId: req.headers['x-request-id'],
    }),
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-api-key"]',
        'res.headers["set-cookie"]',
      ],
      censor: '[Redacted]',
    },
  });
}
