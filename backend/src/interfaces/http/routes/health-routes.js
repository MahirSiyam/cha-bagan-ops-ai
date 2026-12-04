import { Router } from 'express';

/**
 * @param {{ live: Function, ready: Function }} healthController
 */
export function createHealthRouter(healthController) {
  const router = Router();
  router.get('/live', (req, res, next) => {
    try {
      healthController.live(req, res);
    } catch (error) {
      next(error);
    }
  });
  router.get('/ready', (req, res, next) => {
    Promise.resolve(healthController.ready(req, res)).catch(next);
  });
  return router;
}
