import { Router } from 'express';

/**
 * R9 routes under /api/v1
 * @param {{
 *   requireAuth: import('express').RequestHandler,
 *   evidenceCorrelationController: Record<string, Function>,
 * }} deps
 */
export function createEvidenceCorrelationRouter(deps) {
  const router = Router();
  const c = deps.evidenceCorrelationController;

  router.use(deps.requireAuth);

  router.post('/incidents/:incidentId/correlate', (req, res, next) => {
    Promise.resolve(c.correlate(req, res)).catch(next);
  });

  router.get('/incidents/:incidentId/evidence', (req, res, next) => {
    Promise.resolve(c.getIncidentEvidence(req, res)).catch(next);
  });

  router.get('/incidents/:incidentId/evidence/graph', (req, res, next) => {
    Promise.resolve(c.getGraph(req, res)).catch(next);
  });

  router.get('/incidents/:incidentId/evidence/gaps', (req, res, next) => {
    Promise.resolve(c.getGaps(req, res)).catch(next);
  });

  router.get('/incidents/:incidentId/evidence/bundles', (req, res, next) => {
    Promise.resolve(c.getBundles(req, res)).catch(next);
  });

  router.get('/incidents/:incidentId/evidence/queries', (req, res, next) => {
    Promise.resolve(c.getQueries(req, res)).catch(next);
  });

  router.get('/evidence/queries/:queryId', (req, res, next) => {
    Promise.resolve(c.getQueryById(req, res)).catch(next);
  });

  router.get('/evidence/:evidenceId/provenance', (req, res, next) => {
    Promise.resolve(c.getEvidenceProvenance(req, res)).catch(next);
  });

  return router;
}
