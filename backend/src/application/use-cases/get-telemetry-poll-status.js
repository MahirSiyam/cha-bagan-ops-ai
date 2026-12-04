/**
 * GetTelemetryPollStatus — read model for the dashboard: worker configuration, source
 * health, recent poll executions and the newest execution per service. Everything is read
 * from persisted state, so it reflects the real worker (even when it runs in another
 * process) and never shows a success state that did not happen.
 *
 * @param {{
 *   pollState: import('../ports/out/telemetry-poll-state-repository.js').TelemetryPollStateRepository,
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   runtime: () => {
 *     enabled: boolean,
 *     mode: 'live'|'fixture',
 *     intervalMs: number,
 *     queryWindowMs: number,
 *     autoDetectionEnabled: boolean,
 *     autoInvestigationEnabled: boolean,
 *     runId: string|null,
 *     workerRunning: boolean,
 *   },
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createGetTelemetryPollStatus(deps) {
  /**
   * @param {{ runId?: string, limit?: number }} [input]
   */
  return async function getTelemetryPollStatus(input = {}) {
    const runtime = deps.runtime();
    const runId = input.runId ?? runtime.runId ?? undefined;
    const [sources, executions, activeIncidents] = await Promise.all([
      deps.pollState.listSourceHealth(),
      deps.pollState.listExecutions({ runId, limit: Math.min(input.limit ?? 50, 200) }),
      runId
        ? deps.incidents.list({ runId }).then((list) => list.filter((i) => i.status !== 'RESOLVED'))
        : Promise.resolve([]),
    ]);

    const lastFinished = executions.find((e) => e.finishedAt && e.status !== 'RUNNING');
    const lastSuccess = executions.find((e) => e.status === 'SUCCEEDED');
    const lastDetection = executions.find((e) => {
      const outcome = /** @type {any} */ (e.detection)?.outcome;
      return outcome === 'EVALUATED';
    });

    /** @type {Map<string, any>} */
    const latestByService = new Map();
    for (const e of executions) {
      if (!latestByService.has(e.serviceId)) latestByService.set(e.serviceId, e);
    }

    const nowMs = Date.parse(deps.clock.nowIso());
    // Totals over the returned window (recent history), not lifetime totals.
    const totals = executions.reduce(
      (acc, e) => ({
        metricSeries: acc.metricSeries + e.metricSeries,
        logEntries: acc.logEntries + e.logEntries,
        observationsStored: acc.observationsStored + e.observationsStored,
        observationsInsufficient: acc.observationsInsufficient + e.observationsInsufficient,
      }),
      { metricSeries: 0, logEntries: 0, observationsStored: 0, observationsInsufficient: 0 },
    );

    return {
      worker: {
        enabled: runtime.enabled,
        running: runtime.workerRunning,
        mode: runtime.mode,
        intervalMs: runtime.intervalMs,
        queryWindowMs: runtime.queryWindowMs,
        autoDetectionEnabled: runtime.autoDetectionEnabled,
        autoInvestigationEnabled: runtime.autoInvestigationEnabled,
        runId: runId ?? null,
        lastPollAt: lastFinished?.finishedAt ?? null,
        lastSuccessfulPollAt: lastSuccess?.finishedAt ?? null,
        lastDetectionAt: lastDetection?.finishedAt ?? null,
        nextPollAt:
          runtime.enabled && runtime.workerRunning && lastFinished?.finishedAt
            ? new Date(Date.parse(lastFinished.finishedAt) + runtime.intervalMs).toISOString()
            : null,
      },
      sources: ['PROMETHEUS', 'LOKI'].map(
        (name) =>
          sources.find((s) => s.source === name) ?? {
            source: name, status: 'UNKNOWN', lastCheckedAt: null, lastSuccessAt: null,
            lastError: null, consecutiveFailures: 0, latencyMs: null,
          },
      ),
      totals,
      services: [...latestByService.values()].map((e) => ({
        serviceId: e.serviceId,
        status: e.status,
        finishedAt: e.finishedAt,
        ageSeconds: e.finishedAt ? Math.round((nowMs - Date.parse(e.finishedAt)) / 1000) : null,
        metricSeries: e.metricSeries,
        logEntries: e.logEntries,
        observationsStored: e.observationsStored,
        observationsInsufficient: e.observationsInsufficient,
        detection: e.detection,
        warnings: e.warnings,
        error: e.error,
      })),
      recentExecutions: executions.slice(0, 20),
      activeIncidents: activeIncidents.map((i) => ({
        id: i.id, serviceId: i.serviceId, status: i.status, summary: i.summary, detectedAt: i.detectedAt,
      })),
    };
  };
}
