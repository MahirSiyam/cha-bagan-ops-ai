import { Router } from 'express';

/**
 * @param {{
 *   requireAuth: import('express').RequestHandler,
 *   remediationController: Record<string, Function>,
 * }} deps
 */
export function createRemediationRouter(deps) {
  const router = Router();
  const c = deps.remediationController;

  router.use(deps.requireAuth);

  router.post('/evaluate-safety', (req, res, next) => {
    Promise.resolve(c.evaluateSafety(req, res)).catch(next);
  });

  router.post('/approve', (req, res, next) => {
    Promise.resolve(c.approve(req, res)).catch(next);
  });

  router.post('/reject', (req, res, next) => {
    Promise.resolve(c.reject(req, res)).catch(next);
  });

  router.post('/edit-plan', (req, res, next) => {
    Promise.resolve(c.editPlan(req, res)).catch(next);
  });

  router.post('/execute', (req, res, next) => {
    Promise.resolve(c.execute(req, res)).catch(next);
  });

  router.post('/replay-action', (req, res, next) => {
    Promise.resolve(c.replayAction(req, res)).catch(next);
  });

  return router;
}