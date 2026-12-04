import { Router } from 'express';

/**
 * @param {{
 *   requireAuth: import('express').RequestHandler,
 *   incidentController: Record<string, Function>,
 * }} deps
 */
export function createIncidentRouter(deps) {
  const router = Router();
  const c = deps.incidentController;

  router.use(deps.requireAuth);

  router.get('/', (req, res, next) => {
    Promise.resolve(c.list(req, res)).catch(next);
  });

  router.get('/:incidentId/history', (req, res, next) => {
    Promise.resolve(c.history(req, res)).catch(next);
  });

  router.get('/:incidentId/detections', (req, res, next) => {
    Promise.resolve(c.detections(req, res)).catch(next);
  });

  router.get('/:incidentId/audit', (req, res, next) => {
    Promise.resolve(c.audit(req, res)).catch(next);
  });

  router.post('/:incidentId/investigate', (req, res, next) => {
    Promise.resolve(c.investigate(req, res)).catch(next);
  });

  router.post('/:incidentId/review-attribution', (req, res, next) => {
    Promise.resolve(c.reviewAttribution(req, res)).catch(next);
  });

  router.post('/:incidentId/blast-radius', (req, res, next) => {
    Promise.resolve(c.blastRadius(req, res)).catch(next);
  });

  router.post('/:incidentId/severity', (req, res, next) => {
    Promise.resolve(c.severity(req, res)).catch(next);
  });

  router.post('/:incidentId/propose-remediation', (req, res, next) => {
    Promise.resolve(c.proposeRemediation(req, res)).catch(next);
  });

  router.post('/:incidentId/verify', (req, res, next) => {
    Promise.resolve(c.verify(req, res)).catch(next);
  });

  router.post('/:incidentId/close', (req, res, next) => {
    Promise.resolve(c.close(req, res)).catch(next);
  });

  router.post('/:incidentId/reopen', (req, res, next) => {
    Promise.resolve(c.reopen(req, res)).catch(next);
  });

  return router;
}