import { Router } from 'express';

/**
 * Authenticated R7 telemetry health routes under /api/v1/telemetry.
 * @param {{
 *   requireAuth: import('express').RequestHandler,
 *   telemetryHealthController: ReturnType<import('../controllers/telemetry-health-controller.js').createTelemetryHealthController>,
 * }} deps
 */
export function createTelemetryHealthRouter(deps) {
  const router = Router();
  const c = deps.telemetryHealthController;

  router.use(deps.requireAuth);

  router.get('/health', (req, res, next) => {
    Promise.resolve(c.health(req, res)).catch(next);
  });
  router.get('/sources', (req, res, next) => {
    Promise.resolve(c.sources(req, res)).catch(next);
  });
  router.get('/quality', (req, res, next) => {
    Promise.resolve(c.quality(req, res)).catch(next);
  });
  router.get('/gaps', (req, res, next) => {
    Promise.resolve(c.gaps(req, res)).catch(next);
  });
  router.get('/collection-runs', (req, res, next) => {
    Promise.resolve(c.collectionRuns(req, res)).catch(next);
  });
  router.get('/quality-events', (req, res, next) => {
    Promise.resolve(c.qualityEvents(req, res)).catch(next);
  });
  router.post('/faults/:fault', (req, res, next) => {
    Promise.resolve(c.injectFault(req, res)).catch(next);
  });

  return router;
}
