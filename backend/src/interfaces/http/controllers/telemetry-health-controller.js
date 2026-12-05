/**
 * R7 telemetry health / quality / gaps API (driving adapter).
 * @param {{
 *   assessTelemetryHealth: () => Promise<any>,
 *   injectTelemetryFault: (input: any) => Promise<any>,
 *   telemetryHealth: import('../../../application/ports/out/telemetry-health.js').TelemetryHealthRepository,
 * }} deps
 */
export function createTelemetryHealthController(deps) {
  return {
    async health(_req, res) {
      const snapshot = await deps.assessTelemetryHealth();
      res.status(200).json(snapshot);
    },

    async sources(_req, res) {
      const latest = await deps.telemetryHealth.latestSnapshot();
      if (!latest) {
        const snapshot = await deps.assessTelemetryHealth();
        res.status(200).json({ sources: snapshot.sources, platformState: snapshot.platformState });
        return;
      }
      res.status(200).json({
        sources: latest.sources,
        platformState: latest.platformState,
        capturedAt: latest.capturedAt,
      });
    },

    async quality(req, res) {
      const limit = Math.min(Number(req.query.limit ?? 50), 200);
      const latest = (await deps.telemetryHealth.latestSnapshot()) ?? (await deps.assessTelemetryHealth());
      const events = await deps.telemetryHealth.listQualityEvents({ limit });
      res.status(200).json({
        platformState: latest.platformState,
        attributionAllowed: latest.attributionAllowed,
        reasons: latest.reasons,
        events,
      });
    },

    async gaps(req, res) {
      const limit = Math.min(Number(req.query.limit ?? 50), 200);
      const gaps = await deps.telemetryHealth.listGaps({
        limit,
        runId: req.query.runId ? String(req.query.runId) : undefined,
        source: req.query.source ? String(req.query.source) : undefined,
      });
      res.status(200).json({ gaps });
    },

    async collectionRuns(req, res) {
      const limit = Math.min(Number(req.query.limit ?? 50), 200);
      const runs = await deps.telemetryHealth.listCollectionRuns(limit);
      res.status(200).json({ collectionRuns: runs });
    },

    async qualityEvents(req, res) {
      const limit = Math.min(Number(req.query.limit ?? 100), 500);
      const events = await deps.telemetryHealth.listQualityEvents({
        limit,
        code: req.query.code ? String(req.query.code) : undefined,
        runId: req.query.runId ? String(req.query.runId) : undefined,
      });
      res.status(200).json({ events });
    },

    async injectFault(req, res) {
      const fault = String(req.params.fault ?? req.body?.fault ?? '');
      const result = await deps.injectTelemetryFault({
        fault,
        runId: req.body?.runId ?? null,
        serviceId: req.body?.serviceId ?? null,
        payload: req.body?.payload ?? req.body ?? {},
      });
      res.status(200).json(result);
    },
  };
}
