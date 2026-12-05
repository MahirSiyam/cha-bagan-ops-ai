import express from 'express';
import cors from 'cors';
import { createApiRouter } from './interfaces/http/create-router.js';
import { createRequestLogger } from './interfaces/http/middleware/request-logger.js';
import { errorHandler } from './interfaces/http/middleware/error-handler.js';
import { notFoundHandler } from './interfaces/http/middleware/not-found.js';

/**
 * Express application factory.
 * @param {ReturnType<import('./bootstrap/container.js').createContainer>} container
 */
export function createApp(container) {
  const app = express();

  app.disable('x-powered-by');
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || container.env.CORS_ORIGINS.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`CORS origin not allowed: ${origin}`));
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(createRequestLogger(container.logger));

  app.get('/', (_req, res) => {
    res.status(200).json({
      name: 'cha-bagan-ops-ai',
      service: 'backend',
      status: 'ok',
      telemetryMode: container.ports.telemetryMode,
    });
  });

  app.use(
    '/api',
    createApiRouter({
      healthController: container.healthController,
      requireAuth: container.requireAuth,
      directoryController: container.directoryController,
      telemetryController: container.telemetryController,
      telemetryHealthController: container.telemetryHealthController,
      incidentController: container.incidentController,
      remediationController: container.remediationController,
      sloController: container.sloController,
      advancedSloController: container.advancedSloController,
      evidenceCorrelationController: container.evidenceCorrelationController,
      overviewController: container.overviewController,
      meshController: container.meshController,
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
