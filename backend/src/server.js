import './load-env.js';
import './instrumentation.js';
import { createContainer } from './bootstrap/container.js';
import { createApp } from './app.js';
import { startTelemetryPollWorker } from './interfaces/workers/telemetry-poll.worker.js';

/**
 * Resolve the LIVE scenario run that polled telemetry is attached to.
 * Order: TELEMETRY_POLL_RUN_ID -> newest RUNNING LIVE run (restart recovery) -> create one.
 * @param {ReturnType<typeof createContainer>} container
 */
async function resolveLiveRunId(container) {
  if (container.env.TELEMETRY_POLL_RUN_ID) {
    return container.env.TELEMETRY_POLL_RUN_ID;
  }
  const existing = await container.ports.scenarioRuns.findLatestLive?.();
  if (existing) {
    container.logger.info({ runId: existing.id }, 'resuming existing LIVE run for telemetry polling');
    return existing.id;
  }
  const run = await container.ports.scenarioRuns.create({
    scenarioCode: null,
    source: 'LIVE',
    fixtureVersion: null,
    fixtureDigest: null,
    simulatedNow: null,
    status: 'RUNNING',
    endedAt: null,
    assumptions: { createdBy: 'telemetry-poll-worker' },
  });
  container.logger.info({ runId: run.id }, 'created LIVE run for telemetry polling');
  return run.id;
}

/**
 * Services to poll: TELEMETRY_POLL_SERVICE_IDS (comma list) or all active on-edge services.
 * @param {ReturnType<typeof createContainer>} container
 */
async function resolveServiceIds(container) {
  const configured = container.env.TELEMETRY_POLL_SERVICE_IDS;
  if (configured) {
    return configured.split(',').map((id) => id.trim()).filter(Boolean);
  }
  const services = (await container.ports.services?.list({ activeOnly: true })) ?? [];
  return services.filter((svc) => svc.onEdgePath).map((svc) => svc.id);
}

async function main() {
  const container = createContainer();
  const app = createApp(container);
  const { HOST, PORT } = container.env;

  /** @type {{ stop: (waitMs?: number) => Promise<void> } | null} */
  let pollWorker = null;
  if (container.env.TELEMETRY_POLL_ENABLED) {
    if (container.env.TELEMETRY_MODE !== 'live') {
      container.logger.warn(
        'TELEMETRY_POLL_ENABLED=true but TELEMETRY_MODE is not "live"; polling cycles will be recorded as skipped',
      );
    }
    const runId = await resolveLiveRunId(container);
    container.pollRuntime.runId = runId;
    pollWorker = startTelemetryPollWorker({
      pollTelemetry: container.useCases.pollTelemetry,
      getTargets: async () => {
        const serviceIds = await resolveServiceIds(container);
        return serviceIds.map((serviceId) => ({ runId, serviceId }));
      },
      logger: container.logger,
      intervalMs: container.env.TELEMETRY_POLL_INTERVAL_MS,
      maxBackoffMs: container.env.TELEMETRY_BACKOFF_MAX_MS,
    });
    container.pollRuntime.workerRunning = true;
  }

  const server = app.listen(PORT, HOST, () => {
    container.logger.info(
      {
        host: HOST,
        port: PORT,
        telemetryMode: container.ports.telemetryMode,
        telemetryPoll: container.env.TELEMETRY_POLL_ENABLED,
      },
      'backend listening',
    );
  });

  const shutdown = async (signal) => {
    container.logger.info({ signal }, 'shutting down');
    container.pollRuntime.workerRunning = false;
    await pollWorker?.stop();
    server.close(async () => {
      await container.dispose();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
