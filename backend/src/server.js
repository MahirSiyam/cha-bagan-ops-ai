import './load-env.js';
import './instrumentation.js';
import { createContainer } from './bootstrap/container.js';
import { createApp } from './app.js';
import { startTelemetryPollWorker } from './interfaces/workers/telemetry-poll.worker.js';

async function main() {
  const container = createContainer();
  const app = createApp(container);
  const { HOST, PORT } = container.env;

  /** @type {{ stop: () => void } | null} */
  let pollWorker = null;
  if (container.env.TELEMETRY_POLL_ENABLED) {
    pollWorker = startTelemetryPollWorker({
      collectObservations: container.useCases.collectObservations,
      logger: container.logger,
      intervalMs: container.env.TELEMETRY_POLL_INTERVAL_MS,
      getWindow: () => {
        const to = container.ports.clock.nowIso();
        const from = new Date(
          Date.now() - container.env.TELEMETRY_POLL_INTERVAL_MS,
        ).toISOString();
        return {
          runId: process.env.TELEMETRY_POLL_RUN_ID || '00000000-0000-4000-8000-000000000001',
          serviceId: process.env.TELEMETRY_POLL_SERVICE_ID || 'payments-api',
          from,
          to,
        };
      },
    });
  }

  const server = app.listen(PORT, HOST, () => {
    container.logger.info(
      {
        host: HOST,
        port: PORT,
        telemetryMode: container.ports.telemetryMode,
      },
      'backend listening',
    );
  });

  const shutdown = async (signal) => {
    container.logger.info({ signal }, 'shutting down');
    pollWorker?.stop();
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
