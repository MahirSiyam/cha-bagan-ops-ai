/**
 * Autonomous telemetry poll worker (driving adapter).
 *
 * Calls the PollTelemetry use case directly (no internal HTTP). Responsibilities that
 * belong to the adapter, not the use case:
 *  - scheduling with a self-rescheduling timeout, so cycles can never overlap;
 *  - per-service bounded exponential backoff (with jitter) after failed/degraded cycles;
 *  - graceful shutdown that waits for the in-flight cycle.
 *
 * Mutual exclusion across several worker instances is handled by the use case's lease.
 *
 * @param {{
 *   pollTelemetry: (input: { runId: string, serviceId: string }) => Promise<{ status: string, error?: string|null }>,
 *   getTargets: () => Promise<Array<{ runId: string, serviceId: string }>> | Array<{ runId: string, serviceId: string }>,
 *   logger: { info: Function, warn: Function },
 *   intervalMs: number,
 *   maxBackoffMs?: number,
 *   random?: () => number,
 *   now?: () => number,
 * }} deps
 */
export function startTelemetryPollWorker(deps) {
  const maxBackoffMs = deps.maxBackoffMs ?? 300_000;
  const random = deps.random ?? Math.random;
  const now = deps.now ?? Date.now;

  let stopped = false;
  /** @type {Promise<void>|null} */
  let inFlight = null;
  /** @type {ReturnType<typeof setTimeout>|null} */
  let timer = null;
  /** @type {Map<string, { failures: number, retryAt: number }>} */
  const backoff = new Map();
  const state = {
    running: true,
    cycles: 0,
    lastCycleStartedAt: /** @type {string|null} */ (null),
    lastCycleFinishedAt: /** @type {string|null} */ (null),
  };

  /** @param {number} failures */
  const delayFor = (failures) => {
    const exp = Math.min(maxBackoffMs, deps.intervalMs * 2 ** failures);
    return Math.min(maxBackoffMs, exp + Math.floor(random() * deps.intervalMs * 0.2));
  };

  const cycle = async () => {
    state.cycles += 1;
    state.lastCycleStartedAt = new Date(now()).toISOString();
    let targets;
    try {
      targets = await deps.getTargets();
    } catch (error) {
      deps.logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        'telemetry poll could not resolve targets',
      );
      return;
    }

    for (const target of targets) {
      if (stopped) break;
      const key = `${target.runId}:${target.serviceId}`;
      const waiting = backoff.get(key);
      if (waiting && waiting.retryAt > now()) continue;

      try {
        const result = await deps.pollTelemetry(target);
        if (result.status === 'FAILED' || result.status === 'DEGRADED') {
          const failures = (waiting?.failures ?? 0) + 1;
          const delay = delayFor(failures);
          backoff.set(key, { failures, retryAt: now() + delay });
          deps.logger.warn(
            { serviceId: target.serviceId, status: result.status, failures, backoffMs: delay, err: result.error ?? null },
            'telemetry poll cycle failed/degraded; backing off',
          );
        } else {
          backoff.delete(key);
          if (result.status === 'SUCCEEDED' || result.status === 'INSUFFICIENT_EVIDENCE') {
            deps.logger.info({ serviceId: target.serviceId, status: result.status }, 'telemetry poll cycle completed');
          }
        }
      } catch (error) {
        // pollTelemetry reports its own failures; this guards against unexpected throws.
        const failures = (waiting?.failures ?? 0) + 1;
        backoff.set(key, { failures, retryAt: now() + delayFor(failures) });
        deps.logger.warn(
          { serviceId: target.serviceId, err: error instanceof Error ? error.message : String(error) },
          'telemetry poll cycle threw; backing off',
        );
      }
    }
    state.lastCycleFinishedAt = new Date(now()).toISOString();
  };

  const schedule = (delayMs) => {
    if (stopped) return;
    timer = setTimeout(() => {
      inFlight = cycle()
        .catch(() => {})
        .finally(() => {
          inFlight = null;
          schedule(deps.intervalMs);
        });
    }, delayMs);
  };

  // First cycle runs immediately, subsequent ones are scheduled after completion.
  inFlight = cycle()
    .catch(() => {})
    .finally(() => {
      inFlight = null;
      schedule(deps.intervalMs);
    });

  return {
    state,
    /** Stop scheduling and wait for the in-flight cycle (bounded). */
    async stop(waitMs = 15_000) {
      stopped = true;
      state.running = false;
      if (timer) clearTimeout(timer);
      if (inFlight) {
        await Promise.race([inFlight, new Promise((resolve) => setTimeout(resolve, waitMs))]);
      }
    },
  };
}
