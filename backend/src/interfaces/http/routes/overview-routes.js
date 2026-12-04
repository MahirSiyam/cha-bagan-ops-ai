import { Router } from 'express';

/**
 * @param {{
 *   requireAuth: import('express').RequestHandler,
 *   overviewController: { get: Function },
 * }} deps
 */
export function createOverviewRouter(deps) {
  const router = Router();
  router.use(deps.requireAuth);
  router.get('/', (req, res, next) => {
    Promise.resolve(deps.overviewController.get(req, res)).catch(next);
  });
  return router;
}