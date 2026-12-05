import { Router } from 'express';

/**
 * R8 routes: /api/v1/slo, /api/v1/merchants, /api/v1/alerts
 * @param {{
 *   requireAuth: import('express').RequestHandler,
 *   advancedSloController: Record<string, Function>,
 * }} deps
 */
export function createAdvancedSloRouter(deps) {
  const router = Router();
  const c = deps.advancedSloController;

  router.use(deps.requireAuth);

  const slo = Router();
  slo.get('/', (req, res, next) => Promise.resolve(c.listSlo(req, res)).catch(next));
  slo.get('/:id/evaluations', (req, res, next) =>
    Promise.resolve(c.getEvaluations(req, res)).catch(next),
  );
  slo.get('/:id/burn-rates', (req, res, next) =>
    Promise.resolve(c.getBurnRates(req, res)).catch(next),
  );
  slo.get('/:id/coverage', (req, res, next) =>
    Promise.resolve(c.getCoverage(req, res)).catch(next),
  );
  slo.get('/:id/latency', (req, res, next) =>
    Promise.resolve(c.getLatency(req, res)).catch(next),
  );
  slo.get('/:id/timeslices', (req, res, next) =>
    Promise.resolve(c.getTimeslices(req, res)).catch(next),
  );
  slo.get('/:id/export', (req, res, next) =>
    Promise.resolve(c.exportSlo(req, res)).catch(next),
  );
  slo.patch('/:id', (req, res, next) => Promise.resolve(c.patchSlo(req, res)).catch(next));
  slo.post('/evaluate-historical', (req, res, next) =>
    Promise.resolve(c.evaluateHistorical(req, res)).catch(next),
  );
  router.use('/slo', slo);

  const merchants = Router();
  merchants.get('/', (req, res, next) =>
    Promise.resolve(c.listMerchants(req, res)).catch(next),
  );
  merchants.get('/:id/slo', (req, res, next) =>
    Promise.resolve(c.getMerchantSlo(req, res)).catch(next),
  );
  merchants.get('/:id/evaluations', (req, res, next) =>
    Promise.resolve(c.getMerchantEvaluations(req, res)).catch(next),
  );
  router.use('/merchants', merchants);

  router.get('/alerts', (req, res, next) =>
    Promise.resolve(c.listAlerts(req, res)).catch(next),
  );

  return router;
}
