import { operatorContextFromRequest } from '../helpers/operator-context.js';

/**
 * @param {object} deps
 */
export function createRemediationController(deps) {
  return {
    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async evaluateSafety(req, res) {
      const body = req.body ?? {};
      const { operatorRole } = operatorContextFromRequest(req);
      const result = await deps.evaluateActionSafety({
        actionId: String(body.actionId ?? ''),
        operatorRole,
        operatorAuthorized: body.operatorAuthorized,
        controllerOwned: body.controllerOwned,
        controllerName: body.controllerName,
        isEmergency: body.isEmergency,
        emergencyRecordId: body.emergencyRecordId,
        recentChanges: body.recentChanges,
        withinSyncWindow: body.withinSyncWindow,
        autonomyLevel: body.autonomyLevel,
        persist: body.persist,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async approve(req, res) {
      const body = req.body ?? {};
      const { operatorRole, operatorId } = operatorContextFromRequest(req);
      const result = await deps.approveAction({
        operatorRole,
        operatorId,
        actionId: String(body.actionId ?? ''),
        expectedDigest: String(body.expectedDigest ?? ''),
        rationale: String(body.rationale ?? ''),
        expiresAt: body.expiresAt,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async reject(req, res) {
      const body = req.body ?? {};
      const { operatorRole, operatorId } = operatorContextFromRequest(req);
      const result = await deps.rejectAction({
        operatorRole,
        operatorId,
        actionId: String(body.actionId ?? ''),
        rationale: String(body.rationale ?? ''),
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async editPlan(req, res) {
      const body = req.body ?? {};
      const { operatorRole, operatorId } = operatorContextFromRequest(req);
      const result = await deps.editPlan({
        operatorRole,
        operatorId,
        planId: String(body.planId ?? ''),
        summary: body.summary,
        rationale: body.rationale,
        actions: body.actions ?? [],
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async execute(req, res) {
      const body = req.body ?? {};
      const { operatorRole, operatorId } = operatorContextFromRequest(req);
      const result = await deps.executeRemediation({
        operatorRole,
        operatorId,
        incidentId: String(body.incidentId ?? ''),
        actionId: String(body.actionId ?? ''),
        idempotencyKey: String(body.idempotencyKey ?? ''),
        expectedDigest: String(body.expectedDigest ?? ''),
        controllerOwned: body.controllerOwned,
        controllerName: body.controllerName,
        recentChanges: body.recentChanges,
        dryRun: body.dryRun,
        expectedBefore: body.expectedBefore,
        expectedVersion: body.expectedVersion,
        queue: body.queue,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async replayAction(req, res) {
      const body = req.body ?? {};
      const { operatorRole, operatorId } = operatorContextFromRequest(req);
      const result = await deps.replayAction({
        incidentId: String(body.incidentId ?? ''),
        idempotencyKey: String(body.idempotencyKey ?? ''),
        actionDigest: String(body.actionDigest ?? ''),
        actorLabel: operatorRole,
        actorId: operatorId,
      });
      res.status(200).json(result);
    },
  };
}