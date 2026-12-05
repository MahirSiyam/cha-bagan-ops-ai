import {
  historicalSloBodySchema,
  listQuerySchema,
  parseOrThrow,
  patchSloBodySchema,
} from '../validation/slo-schemas.js';
import { operatorContextFromRequest } from '../helpers/operator-context.js';

const SYNTHETIC_MERCHANTS = [
  { id: 'M-1001', displayName: 'Synthetic merchant 1001', active: true },
  { id: 'M-1007', displayName: 'Synthetic merchant 1007', active: true },
  { id: 'M-2044', displayName: 'Synthetic merchant 2044', active: true },
];

/**
 * R8 advanced SLO / merchant / alert HTTP adapters.
 * @param {object} deps
 */
export function createAdvancedSloController(deps) {
  return {
    async listSlo(req, res) {
      const query = parseOrThrow(listQuerySchema, req.query);
      const configs = await deps.sloConfigs.list({
        serviceId: query.serviceId,
        activeOnly: true,
      });
      res.status(200).json({ items: configs, limit: query.limit ?? configs.length });
    },

    async getEvaluations(req, res) {
      const id = String(req.params.id);
      const query = parseOrThrow(listQuerySchema, req.query);
      if (!deps.listSliByConfig) {
        res.status(200).json({ sloConfigId: id, evaluations: [] });
        return;
      }
      const evaluations = await deps.listSliByConfig(id, query);
      res.status(200).json({ sloConfigId: id, evaluations });
    },

    async getBurnRates(req, res) {
      const id = String(req.params.id);
      const cache = deps.evaluationCache?.get(id);
      res.status(200).json({
        sloConfigId: id,
        burn: cache?.result?.burn ?? null,
        latencyBurn: cache?.result?.latencyBurn ?? null,
      });
    },

    async getCoverage(req, res) {
      const id = String(req.params.id);
      const cache = deps.evaluationCache?.get(id);
      res.status(200).json({
        sloConfigId: id,
        coverage: cache?.result?.coverage ?? null,
        noDataAlert: cache?.result?.noDataAlert ?? null,
        counters: cache?.result?.counters
          ? {
              resetCount: cache.result.counters.resetCount,
              ambiguousCount: cache.result.counters.ambiguousCount,
            }
          : null,
      });
    },

    async getLatency(req, res) {
      const id = String(req.params.id);
      const cache = deps.evaluationCache?.get(id);
      res.status(200).json({
        sloConfigId: id,
        latency: cache?.result?.latency ?? null,
        latencyBurn: cache?.result?.latencyBurn ?? null,
      });
    },

    async getTimeslices(req, res) {
      const id = String(req.params.id);
      const cache = deps.evaluationCache?.get(id);
      res.status(200).json({
        sloConfigId: id,
        timeslices: cache?.result?.timeslices ?? null,
        occurrences: cache?.result?.occurrences ?? null,
        strategyComparison: cache?.result?.strategyComparison ?? null,
      });
    },

    async exportSlo(req, res) {
      const id = String(req.params.id);
      const exported = await deps.exportSloConfiguration({ sloConfigId: id });
      const format = typeof req.query.format === 'string' ? req.query.format : 'json';
      if (format === 'yaml') {
        res.status(200).type('text/yaml').send(exported.yaml);
        return;
      }
      res.status(200).json(exported);
    },

    async patchSlo(req, res) {
      const id = String(req.params.id);
      const body = parseOrThrow(patchSloBodySchema, req.body ?? {});
      const { operatorRole, operatorId } = operatorContextFromRequest(req);
      const existing = await deps.sloConfigs.findById(id);
      if (!existing) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'SLO config not found' } });
        return;
      }
      const result = await deps.updateSloConfiguration({
        operatorRole,
        operatorId,
        serviceId: existing.serviceId,
        objective: body.objective ?? existing.objective,
        windowDays: body.windowDays ?? existing.windowDays,
        exclusionRules: body.exclusionRules ?? existing.exclusionRules,
        burnTiers: body.burnTiers ?? existing.burnTiers,
        // R8 fields passed through assumptions until config repo maps them.
        r8: {
          name: body.name,
          route: body.route,
          merchantId: body.merchantId,
          sliType: body.sliType,
          budgetingStrategy: body.budgetingStrategy,
          sliceDurationSeconds: body.sliceDurationSeconds,
          sliceCondition: body.sliceCondition,
          latencyThresholdMs: body.latencyThresholdMs,
          latencyObjective: body.latencyObjective,
          minEligibleRequests: body.minEligibleRequests,
          minCoveragePercent: body.minCoveragePercent,
          freshnessMs: body.freshnessMs,
        },
      });
      res.status(200).json(result);
    },

    async evaluateHistorical(req, res) {
      const body = parseOrThrow(historicalSloBodySchema, req.body ?? {});
      const outcome = await deps.evaluateHistoricalSlo(body);
      if (body.sloConfigId && deps.evaluationCache) {
        deps.evaluationCache.set(body.sloConfigId, outcome);
      }
      // Also key by service for merchant dashboards without config id.
      if (deps.evaluationCache) {
        deps.evaluationCache.set(`service:${body.serviceId}`, outcome);
      }
      res.status(200).json(outcome);
    },

    async listMerchants(_req, res) {
      if (deps.listMerchants) {
        const items = await deps.listMerchants();
        res.status(200).json({ items });
        return;
      }
      res.status(200).json({ items: SYNTHETIC_MERCHANTS });
    },

    async getMerchantSlo(req, res) {
      const merchantId = String(req.params.id);
      const cache = findMerchantCache(deps.evaluationCache, merchantId);
      const merchant = cache?.result?.merchants?.merchants?.find((m) => m.merchantId === merchantId);
      res.status(200).json({
        merchantId,
        merchant: merchant ?? null,
        aggregate: cache?.result?.merchants?.aggregate ?? null,
        serviceId: cache?.result?.serviceId ?? null,
      });
    },

    async getMerchantEvaluations(req, res) {
      const merchantId = String(req.params.id);
      const cache = findMerchantCache(deps.evaluationCache, merchantId);
      const merchant = cache?.result?.merchants?.merchants?.find((m) => m.merchantId === merchantId);
      res.status(200).json({
        merchantId,
        evaluations: merchant
          ? [
              {
                availabilitySli: merchant.availabilitySli,
                latencySli: merchant.latencySli,
                eligibleCount: merchant.eligibleCount,
                failureCount: merchant.failureCount,
                status: merchant.status,
                affectedRoutes: merchant.affectedRoutes,
                confidence: merchant.confidence,
              },
            ]
          : [],
      });
    },

    async listAlerts(req, res) {
      const query = parseOrThrow(listQuerySchema, req.query);
      if (!deps.sloAlerts) {
        res.status(200).json({ items: [] });
        return;
      }
      const items = await deps.sloAlerts.list({
        status: query.status,
        serviceId: query.serviceId,
        merchantId: query.merchantId,
        limit: query.limit,
      });
      res.status(200).json({ items });
    },
  };
}

/**
 * @param {Map<string, any>|undefined} cache
 * @param {string} merchantId
 */
function findMerchantCache(cache, merchantId) {
  if (!cache) return null;
  for (const value of cache.values()) {
    if (value?.result?.merchants?.merchants?.some((m) => m.merchantId === merchantId)) {
      return value;
    }
  }
  return null;
}
