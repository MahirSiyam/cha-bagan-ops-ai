import { Router } from 'express';

/**
 * @param {{
 *   requireAuth: import('express').RequestHandler,
 *   sloController: Record<string, Function>,
 * }} deps
 */
export function createSloRouter(deps) {
  const router = Router();
  const c = deps.sloController;

  router.use(deps.requireAuth);

  router.get('/evaluations', (req, res, next) => {
    Promise.resolve(c.listEvaluations(req, res)).catch(next);
  });

  router.post('/evaluate-sli', (req, res, next) => {
    Promise.resolve(c.evaluateSli(req, res)).catch(next);
  });

  router.post('/evaluate-burn-rate', (req, res, next) => {
    Promise.resolve(c.evaluateBurnRate(req, res)).catch(next);
  });

  router.post('/error-budget', (req, res, next) => {
    Promise.resolve(c.errorBudget(req, res)).catch(next);
  });

  router.post('/detect-anomaly', (req, res, next) => {
    Promise.resolve(c.detectAnomaly(req, res)).catch(next);
  });

  router.post('/update-config', (req, res, next) => {
    Promise.resolve(c.updateConfig(req, res)).catch(next);
  });

  return router;
}