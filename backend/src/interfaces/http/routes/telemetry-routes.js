import { Router } from 'express';

/**
 * @param {{
 *   requireAuth: import('express').RequestHandler,
 *   telemetryController: {
 *     collect: Function,
 *     retrieve: Function,
 *     replay: Function,
 *   },
 * }} deps
 */
export function createTelemetryRouter(deps) {
  const router = Router();
  router.use(deps.requireAuth);

  router.post('/collect', (req, res, next) => {
    Promise.resolve(deps.telemetryController.collect(req, res)).catch(next);
  });
  router.get('/runs/:runId/evidence', (req, res, next) => {
    Promise.resolve(deps.telemetryController.retrieve(req, res)).catch(next);
  });
  router.post('/replay', (req, res, next) => {
    Promise.resolve(deps.telemetryController.replay(req, res)).catch(next);
  });

  return router;
}
