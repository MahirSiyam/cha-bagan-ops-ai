/**
 * @param {{
 *   collectObservations: (input: any) => Promise<unknown>,
 *   retrieveEvidence: (input: any) => Promise<unknown>,
 *   replayFixture: (input: any) => Promise<unknown>,
 *   getTelemetryPollStatus?: (input: any) => Promise<unknown>,
 * }} deps
 */
export function createTelemetryController(deps) {
  return {
    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async collect(req, res) {
      const body = req.body ?? {};
      const result = await deps.collectObservations({
        runId: body.runId,
        serviceId: body.serviceId,
        from: body.from,
        to: body.to,
        observations: body.observations,
        detect: body.detect,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async retrieve(req, res) {
      const result = await deps.retrieveEvidence({
        runId: String(req.params.runId),
        kind: typeof req.query.kind === 'string' ? req.query.kind : undefined,
        serviceId:
          typeof req.query.serviceId === 'string' ? req.query.serviceId : undefined,
        includeObservations: req.query.includeObservations !== 'false',
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async pollStatus(req, res) {
      if (!deps.getTelemetryPollStatus) {
        res.status(503).json({
          error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Poll status is not available' },
        });
        return;
      }
      const result = await deps.getTelemetryPollStatus({
        runId: typeof req.query.runId === 'string' ? req.query.runId : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async replay(req, res) {
      const body = req.body ?? {};
      const result = await deps.replayFixture({
        scenarioCode: body.scenarioCode,
        serviceId: body.serviceId,
        detect: body.detect,
      });
      res.status(200).json(result);
    },
  };
}
