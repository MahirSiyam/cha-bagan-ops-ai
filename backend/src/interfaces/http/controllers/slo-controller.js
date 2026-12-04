import { operatorContextFromRequest } from '../helpers/operator-context.js';

/**
 * @param {object} deps
 */
export function createSloController(deps) {
  return {
    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async evaluateSli(req, res) {
      const body = req.body ?? {};
      const result = await deps.evaluateSli(body);
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async evaluateBurnRate(req, res) {
      const body = req.body ?? {};
      const result = await deps.evaluateBurnRate(body);
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async errorBudget(req, res) {
      const body = req.body ?? {};
      const result = await deps.calculateErrorBudget(body);
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async detectAnomaly(req, res) {
      const body = req.body ?? {};
      const result = await deps.detectAnomaly(body);
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async updateConfig(req, res) {
      const body = req.body ?? {};
      const { operatorRole, operatorId } = operatorContextFromRequest(req);
      const result = await deps.updateSloConfiguration({
        operatorRole,
        operatorId,
        serviceId: String(body.serviceId ?? ''),
        objective: body.objective,
        windowDays: body.windowDays,
        exclusionRules: body.exclusionRules,
        burnTiers: body.burnTiers,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async listEvaluations(req, res) {
      const runId =
        typeof req.query.runId === 'string' ? req.query.runId.trim() : '';
      if (!runId) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Query parameter runId is required',
          },
        });
        return;
      }
      if (!deps.listSliByRun) {
        res.status(503).json({
          error: {
            code: 'DEPENDENCY_UNAVAILABLE',
            message: 'SLO evaluation listing is not available',
          },
        });
        return;
      }
      // Paginated (keyset) history when limit/before/serviceId is supplied; legacy full list otherwise.
      const paged = req.query.limit || req.query.before || req.query.serviceId;
      if (paged && deps.listSliPage) {
        const page = await deps.listSliPage(runId, {
          limit: req.query.limit ? Number(req.query.limit) : undefined,
          before: typeof req.query.before === 'string' ? req.query.before : null,
          serviceId: typeof req.query.serviceId === 'string' ? req.query.serviceId : null,
        });
        res.status(200).json({ runId, evaluations: page.items, nextCursor: page.nextCursor });
        return;
      }
      const evaluations = await deps.listSliByRun(runId);
      res.status(200).json({ runId, evaluations });
    },
  };
}