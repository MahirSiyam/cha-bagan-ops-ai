import { Router } from 'express';

/**
 * @param {{
 *   requireAuth: import('express').RequestHandler,
 *   meshController: { topology: Function },
 * }} deps
 */
export function createMeshRouter(deps) {
  const router = Router();
  router.use(deps.requireAuth);
  router.get('/topology', (req, res, next) => {
    Promise.resolve(deps.meshController.topology(req, res)).catch(next);
  });
  return router;
}