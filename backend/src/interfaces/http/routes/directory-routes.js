import { Router } from 'express';

/**
 * @param {{
 *   requireAuth: import('express').RequestHandler,
 *   directoryController: {
 *     listServices: Function,
 *     listSloConfigs: Function,
 *     getMe: Function,
 *   },
 * }} deps
 */
export function createDirectoryRouter(deps) {
  const router = Router();
  router.use(deps.requireAuth);

  router.get('/services', (req, res, next) => {
    Promise.resolve(deps.directoryController.listServices(req, res)).catch(next);
  });
  router.get('/slo-configs', (req, res, next) => {
    Promise.resolve(deps.directoryController.listSloConfigs(req, res)).catch(next);
  });
  router.get('/me', (req, res, next) => {
    Promise.resolve(deps.directoryController.getMe(req, res)).catch(next);
  });

  return router;
}
