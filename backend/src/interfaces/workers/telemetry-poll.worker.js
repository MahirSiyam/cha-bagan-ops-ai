/**
 * Bounded polling worker for continuous live collection.
 * Failures are logged; they must not block evidence retrieval paths.
 *
 * @param {{
 *   collectObservations: (input: any) => Promise<any>,
 *   logger: { info: Function, warn: Function },
 *   intervalMs: number,
 *   getWindow: () => { runId: string, serviceId: string, from: string, to: string },
 * }} deps
 */
export function startTelemetryPollWorker(deps) {
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    try {
      const window = deps.getWindow();
      const result = await deps.collectObservations(window);
      deps.logger.info(
        {
          runId: window.runId,
          warnings: result.warnings?.length ?? 0,
          observationsStored: result.observationsStored,
        },
        'telemetry poll completed',
      );
    } catch (error) {
      deps.logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        'telemetry poll failed (history remains accessible)',
      );
    }
  };

  const handle = setInterval(() => {
    void tick();
  }, deps.intervalMs);

  void tick();

  return {
    stop() {
      stopped = true;
      clearInterval(handle);
    },
  };
}
