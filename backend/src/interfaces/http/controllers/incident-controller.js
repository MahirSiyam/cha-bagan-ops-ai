import { operatorContextFromRequest } from '../helpers/operator-context.js';

/**
 * Driving adapter for incident read and lifecycle command APIs.
 *
 * @param {object} deps
 */
export function createIncidentController(deps) {
  return {
    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async list(req, res) {
      const filter = {
        runId: typeof req.query.runId === 'string' ? req.query.runId : undefined,
        status:
          typeof req.query.status === 'string' ? req.query.status : undefined,
        serviceId:
          typeof req.query.serviceId === 'string'
            ? req.query.serviceId
            : undefined,
      };
      const result = await deps.listIncidents(filter);
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async history(req, res) {
      const incidentId = String(req.params.incidentId ?? '');
      const result = await deps.getIncidentHistory({ incidentId });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async audit(req, res) {
      const incidentId = String(req.params.incidentId ?? '');
      const history = await deps.getIncidentHistory({ incidentId });
      res.status(200).json({
        incidentId,
        auditEvents: history.auditEvents ?? [],
      });
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async detections(req, res) {
      if (!deps.listIncidentDetections) {
        res.status(503).json({
          error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Incident detections are not available' },
        });
        return;
      }
      const incidentId = String(req.params.incidentId ?? '');
      const detections = await deps.listIncidentDetections(incidentId, {
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ incidentId, detections });
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async investigate(req, res) {
      const incidentId = String(req.params.incidentId ?? '');
      const body = req.body ?? {};
      const result = await deps.investigateIncident({
        incidentId,
        windowStart: body.windowStart,
        windowEnd: body.windowEnd,
        requestKey: body.requestKey,
        traceId: body.traceId,
        anomaly: body.anomaly,
        persist: body.persist,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async reviewAttribution(req, res) {
      const body = req.body ?? {};
      const { operatorRole, operatorId } = operatorContextFromRequest(req);
      const result = await deps.reviewAttribution({
        operatorRole,
        operatorId,
        attributionId: String(body.attributionId ?? ''),
        decision: body.decision,
        reviewNote: body.reviewNote,
        correctedCategory: body.correctedCategory,
        correctedExplanation: body.correctedExplanation,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async blastRadius(req, res) {
      const incidentId = String(req.params.incidentId ?? '');
      const body = req.body ?? {};
      const result = await deps.assessBlastRadius({
        incidentId,
        observations: body.observations,
        evidenceIds: body.evidenceIds,
        persist: body.persist,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async severity(req, res) {
      const incidentId = String(req.params.incidentId ?? '');
      const body = req.body ?? {};
      const result = await deps.determineSeverity({
        incidentId,
        observations: body.observations,
        burnEvaluation: body.burnEvaluation,
        hasConfigAnomaly: body.hasConfigAnomaly,
        hasHealthAnomaly: body.hasHealthAnomaly,
        assessmentId: body.assessmentId,
        persist: body.persist,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async proposeRemediation(req, res) {
      const incidentId = String(req.params.incidentId ?? '');
      const body = req.body ?? {};
      const result = await deps.proposeRemediation({
        incidentId,
        controllerOwned: body.controllerOwned,
        persist: body.persist,
        useLlm: body.useLlm,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async verify(req, res) {
      const incidentId = String(req.params.incidentId ?? '');
      const body = req.body ?? {};
      const result = await deps.verifyRecovery({
        incidentId,
        executionId: body.executionId,
        objective: body.objective,
        recoveryTarget: body.recoveryTarget,
        persist: body.persist,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async close(req, res) {
      const incidentId = String(req.params.incidentId ?? '');
      const body = req.body ?? {};
      const { operatorRole, operatorId } = operatorContextFromRequest(req);
      const result = await deps.closeIncident({
        operatorRole,
        operatorId,
        incidentId,
        verificationId: String(body.verificationId ?? ''),
        rationale: String(body.rationale ?? ''),
        budgetConsumedFailures: body.budgetConsumedFailures,
        budgetConsumedPercent: body.budgetConsumedPercent,
        budgetBasis: body.budgetBasis,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async reopen(req, res) {
      const incidentId = String(req.params.incidentId ?? '');
      const body = req.body ?? {};
      const { operatorRole, operatorId } = operatorContextFromRequest(req);
      const result = await deps.reopenIncident({
        operatorRole,
        operatorId,
        incidentId,
        rationale: String(body.rationale ?? ''),
        createLinkedIncident: body.createLinkedIncident,
      });
      res.status(200).json(result);
    },
  };
}