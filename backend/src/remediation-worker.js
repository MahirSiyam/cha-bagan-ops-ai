import './load-env.js';
import { createContainer } from './bootstrap/container.js';
import { createRemediationExecutionWorker } from './infrastructure/workers/remediation-execution.worker.js';

/**
 * Separate process entry for the remediation execution worker.
 * `npm run worker:remediation`
 */
async function main() {
  const container = createContainer(process.env);
  const pollMs = Number(process.env.REMEDIATION_WORKER_POLL_MS ?? 2000);

  const worker = createRemediationExecutionWorker({
    outbox: container.ports.outbox,
    remediationPort: container.ports.remediationPort,
    incidents: container.ports.incidents,
    executions: container.ports.executions,
    audit: container.ports.audit,
    clock: container.ports.clock,
    workerId: process.env.REMEDIATION_WORKER_ID ?? `remediation-${process.pid}`,
    maxAttempts: Number(process.env.REMEDIATION_WORKER_MAX_ATTEMPTS ?? 5),
    leaseMs: Number(process.env.REMEDIATION_WORKER_LEASE_MS ?? 30_000),
    batchSize: Number(process.env.REMEDIATION_WORKER_BATCH_SIZE ?? 10),
    logger: container.logger,
  });

  container.logger.info({ workerId: worker.workerId }, 'Remediation worker started');

  let stopped = false;
  const shutdown = async () => {
    stopped = true;
    await container.dispose();
  };
  process.on('SIGINT', () => {
    shutdown().finally(() => process.exit(0));
  });
  process.on('SIGTERM', () => {
    shutdown().finally(() => process.exit(0));
  });

  while (!stopped) {
    try {
      const stats = await worker.tick();
      if (stats.claimed > 0) {
        container.logger.info(stats, 'Remediation worker tick');
      }
    } catch (error) {
      container.logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        'Remediation worker tick failed',
      );
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
