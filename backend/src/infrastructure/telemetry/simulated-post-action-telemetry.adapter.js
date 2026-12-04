/**
 * Controlled simulation adapter — derives post-action telemetry from simulated
 * configuration state (+ optional stored observations). Never declares recovery
 * from a scenario identifier or successful command response alone.
 *
 * @param {{
 *   simulatedConfig?: import('../../application/ports/out/simulated-config-repository.js').SimulatedConfigRepository | null,
 *   telemetry?: import('../../application/ports/out/telemetry-repository.js').TelemetryRepository | null,
 *   maxStaleMs?: number,
 *   clock?: { nowIso: () => string },
 * }} deps
 * @returns {import('../../application/ports/out/post-action-telemetry.js').PostActionTelemetry}
 */
export function createSimulatedPostActionTelemetryAdapter(deps) {
  const maxStaleMs = deps.maxStaleMs ?? 15 * 60_000;

  return {
    async query(query) {
      /** @type {object|null} */
      let simulatedConfigSnapshot = null;
      /** @type {Array<object>} */
      let generated = [];

      if (deps.simulatedConfig) {
        try {
          const rows = await deps.simulatedConfig.listByRun(query.runId);
          const latest = rows.sort((a, b) =>
            String(b.updatedAt).localeCompare(String(a.updatedAt)),
          )[0];
          if (latest) {
            simulatedConfigSnapshot = {
              fieldPath: latest.fieldPath,
              value: latest.value,
              version: latest.version,
              updatedAt: latest.updatedAt,
              quarantined: Boolean(
                latest.value &&
                  typeof latest.value === 'object' &&
                  latest.value.quarantined === true,
              ),
              applied: latest.value?.applied ?? latest.value?.revision ?? null,
            };

            const now = Date.parse(deps.clock?.nowIso?.() ?? new Date().toISOString());
            const updatedMs = Date.parse(latest.updatedAt);
            if (!Number.isNaN(updatedMs) && now - updatedMs > maxStaleMs) {
              return {
                available: true,
                stale: true,
                observations: [],
                simulatedConfigSnapshot,
                source: 'simulated-config',
                staleReason: `Simulated state older than ${maxStaleMs}ms`,
              };
            }

            // Synthesize a small post-action request sample from config effect.
            generated = synthesizeObservations(query, simulatedConfigSnapshot);
          }
        } catch {
          // Soft-fail — platform remains readable; verification gets INSUFFICIENT_DATA.
          return {
            available: false,
            stale: false,
            observations: [],
            simulatedConfigSnapshot: null,
            source: 'simulated-config-error',
          };
        }
      }

      /** @type {Array<object>} */
      let stored = [];
      if (deps.telemetry) {
        try {
          const rows = await deps.telemetry.listByRun(query.runId, {
            serviceId: query.serviceId,
          });
          const start = Date.parse(query.windowStart);
          const end = Date.parse(query.windowEnd);
          stored = rows
            .filter((r) => {
              const ts = Date.parse(r.observedAt);
              return !Number.isNaN(ts) && ts >= start && ts <= end;
            })
            .map((r) => ({
              id: r.id,
              serviceId: r.serviceId,
              outcome: r.outcome,
              onEdgePath: r.onEdgePath,
              isCanary: r.isCanary,
              meshRejected: r.meshRejected,
              attemptNumber: r.attemptNumber,
              requestKey: r.requestKey,
              pod: r.raw?.pod,
              raw: r.raw,
              observedAt: r.observedAt,
            }));
        } catch {
          // Telemetry store unavailable — fall back to simulated synthesis only.
        }
      }

      const observations = stored.length > 0 ? stored : generated;
      if (observations.length === 0 && !simulatedConfigSnapshot) {
        return {
          available: false,
          stale: false,
          observations: [],
          simulatedConfigSnapshot: null,
          source: 'none',
        };
      }

      return {
        available: true,
        stale: false,
        observations,
        simulatedConfigSnapshot,
        source: stored.length > 0 ? 'telemetry+simulated' : 'simulated-config',
      };
    },
  };
}

/**
 * @param {import('../../application/ports/out/post-action-telemetry.js').PostActionTelemetryQuery} query
 * @param {object} snapshot
 */
function synthesizeObservations(query, snapshot) {
  const healthy =
    snapshot.quarantined !== true &&
    (snapshot.value == null ||
      snapshot.value?.quarantined !== true ||
      Number(snapshot.value) >= 0);

  /** @type {Array<object>} */
  const out = [];
  for (let i = 0; i < 10; i += 1) {
    out.push({
      id: `sim-obs-${i}`,
      serviceId: query.serviceId,
      outcome: healthy ? 'SUCCESS' : i < 7 ? 'FAILURE' : 'SUCCESS',
      onEdgePath: true,
      isCanary: false,
      meshRejected: false,
      attemptNumber: 1,
      requestKey: `sim-${query.executionId ?? 'x'}-${i}`,
      pod: snapshot.quarantined ? 'quarantined-pod' : 'healthy-pod',
      observedAt: query.windowEnd,
      raw: { synthesized: true, fromConfig: snapshot.fieldPath },
    });
  }

  if (query.causalServiceId && query.causalServiceId !== query.serviceId) {
    out.push({
      id: 'sim-obs-upstream',
      serviceId: query.causalServiceId,
      outcome: healthy ? 'SUCCESS' : 'FAILURE',
      onEdgePath: false,
      isCanary: false,
      meshRejected: false,
      attemptNumber: 1,
      requestKey: `sim-up-${query.executionId ?? 'x'}`,
      observedAt: query.windowEnd,
      raw: { synthesized: true },
    });
  }

  return out;
}
