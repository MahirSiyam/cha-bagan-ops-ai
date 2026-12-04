/**
 * DetectForRun — evaluate stored request observations of a scenario run against each
 * service's active SLO and open (or reuse) a DETECTED incident when the deterministic
 * anomaly engine reports a WARNING/CRITICAL signal. No LLM, no invented data.
 *
 * Triggered automatically right after telemetry is ingested (HTTP collect, fixture replay,
 * poll worker), so an error that arrives is detected in the same call — not on demand.
 *
 * @param {{
 *   telemetry: import('../ports/out/telemetry-repository.js').TelemetryRepository,
 *   sloConfigs: import('../ports/out/slo-config-repository.js').SloConfigRepository,
 *   detectAnomaly: (input: any) => Promise<{ result: any, incidentId: string|null }>,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createDetectForRun(deps) {
  /**
   * @param {{
   *   runId: string,
   *   serviceId?: string,
   *   lookbackSeconds?: number,
   *   openIncident?: boolean,
   * }} input
   */
  return async function detectForRun(input) {
    const lookbackMs = (input.lookbackSeconds ?? 3600) * 1000;
    const rows = await deps.telemetry.listByRun(input.runId, {
      serviceId: input.serviceId,
    });

    /** @type {Map<string, any[]>} */
    const byService = new Map();
    for (const row of rows) {
      const list = byService.get(row.serviceId) ?? [];
      list.push(row);
      byService.set(row.serviceId, list);
    }

    const configs = await deps.sloConfigs.list({ activeOnly: true });
    /** @type {Array<{ serviceId: string, reason: string }>} */
    const skipped = [];
    /** @type {Array<{ serviceId: string, anomalyDetected: boolean, signals: string[], incidentId: string|null }>} */
    const evaluations = [];
    /** @type {Array<{ id: string, serviceId: string, summary: string, signals: string[] }>} */
    const detectedIncidents = [];

    for (const [serviceId, observations] of byService) {
      const config = configs.find((c) => c.serviceId === serviceId);
      if (!config) {
        skipped.push({ serviceId, reason: 'NO_ACTIVE_SLO_CONFIG' });
        continue;
      }

      const times = observations
        .map((o) => Date.parse(o.observedAt))
        .filter((t) => !Number.isNaN(t));
      if (times.length === 0) {
        skipped.push({ serviceId, reason: 'NO_TIMESTAMPED_OBSERVATIONS' });
        continue;
      }
      // Data-driven window: ends at the newest observation, never in the future.
      const earliest = Math.min(...times);
      const endMs = Math.max(...times);
      const startMs = Math.max(earliest, endMs - lookbackMs);
      const windowEnd = new Date(endMs).toISOString();
      const windowStart = new Date(startMs).toISOString();
      const inWindow = observations.filter((o) => {
        const t = Date.parse(o.observedAt);
        return t >= startMs && t <= endMs;
      });

      const { result, incidentId } = await deps.detectAnomaly({
        runId: input.runId,
        sloConfigId: config.id,
        serviceId,
        evaluatedAt: windowEnd,
        // Engines require a non-empty window; widen a single-instant window by 1s.
        windowStart: startMs === endMs ? new Date(startMs - 1000).toISOString() : windowStart,
        windowEnd,
        objective: config.objective,
        windowDays: config.windowDays,
        exclusionRules: config.exclusionRules,
        tiers: config.burnTiers,
        observations: inWindow,
        source: 'REQUESTS',
        telemetrySpanSeconds: Math.max(1, Math.round((endMs - earliest) / 1000)),
        persist: true,
        openIncidentOnDetect: input.openIncident !== false,
      });

      const signals = result.signals.map((s) => s.code);
      evaluations.push({
        serviceId,
        anomalyDetected: result.anomalyDetected,
        signals,
        incidentId,
      });
      if (incidentId) {
        detectedIncidents.push({
          id: incidentId,
          serviceId,
          summary: `SLO anomaly detected on ${serviceId}`,
          signals,
        });
      }
    }

    return {
      runId: input.runId,
      detectedAt: deps.clock.nowIso(),
      evaluations,
      skipped,
      detectedIncidents,
    };
  };
}
