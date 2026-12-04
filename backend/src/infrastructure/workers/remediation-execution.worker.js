/**
 * Separate execution worker — claims outbox commands atomically, bounded retries,
 * lease recovery, preserves queued work across restarts, escalates permanent failures.
 *
 * Does not mark incidents RESOLVED.
 *
 * @param {{
 *   outbox: import('../../application/ports/out/outbox-repository.js').OutboxRepository,
 *   remediationPort: import('../../application/ports/out/remediation.js').Remediation,
 *   incidents?: import('../../application/ports/out/incident-repository.js').IncidentRepository | null,
 *   executions?: import('../../application/ports/out/execution-repository.js').ExecutionRepository | null,
 *   audit?: import('../../application/ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../../application/ports/out/clock.js').Clock,
 *   workerId?: string,
 *   maxAttempts?: number,
 *   leaseMs?: number,
 *   batchSize?: number,
 *   logger?: { info: Function, warn: Function, error: Function },
 * }} deps
 */
export function createRemediationExecutionWorker(deps) {
  const workerId = deps.workerId ?? `worker-${process.pid}`;
  const maxAttempts = deps.maxAttempts ?? 5;
  const leaseMs = deps.leaseMs ?? 30_000;
  const batchSize = deps.batchSize ?? 10;
  const log = deps.logger ?? {
    info: () => {},
    warn: () => {},
    error: () => {},
  };

  return {
    workerId,

    /**
     * Single poll/claim/process cycle — safe to call after restart.
     * @returns {Promise<{ claimed: number, processed: number, failed: number, escalated: number }>}
     */
    async tick() {
      const claimed = await deps.outbox.claim({
        workerId,
        limit: batchSize,
        leaseMs,
        nowIso: deps.clock.nowIso(),
      });

      let processed = 0;
      let failed = 0;
      let escalated = 0;

      for (const event of claimed) {
        try {
          await processEvent(event);
          await deps.outbox.update(event.id, {
            status: 'DONE',
            processedAt: deps.clock.nowIso(),
            lockedUntil: null,
          });
          processed += 1;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          log.error({ err: message, eventId: event.id }, 'outbox processing failed');

          if (event.attempts >= maxAttempts) {
            await deps.outbox.update(event.id, {
              status: 'FAILED',
              processedAt: deps.clock.nowIso(),
              lockedUntil: null,
            });
            escalated += 1;
            await escalate(event, message);
          } else {
            const backoffMs = Math.min(60_000, 1000 * 2 ** event.attempts);
            await deps.outbox.update(event.id, {
              status: 'PENDING',
              availableAt: new Date(Date.now() + backoffMs).toISOString(),
              lockedUntil: null,
              attempts: event.attempts,
            });
            failed += 1;
          }
        }
      }

      return { claimed: claimed.length, processed, failed, escalated };
    },
  };

  /**
   * @param {import('../../application/ports/out/outbox-repository.js').OutboxEvent} event
   */
  async function processEvent(event) {
    if (event.eventType === 'remediation.execution.succeeded') {
      // Side effect already applied synchronously in ExecuteRemediation for simulated MVP.
      // Worker acknowledges / reconciles only.
      log.info({ eventId: event.id }, 'ack simulated execution success');
      return;
    }

    if (event.eventType === 'remediation.command.execute') {
      const payload = event.payload ?? {};
      const command = /** @type {any} */ (payload.command ?? payload);
      await deps.remediationPort.execute({
        actionId: String(command.actionId),
        commandId: String(command.commandId ?? event.id),
        type: String(command.ladder ?? command.type ?? 'ESCALATE'),
        params: command.arguments ?? command.params ?? {},
        actionDigest: String(command.actionDigest),
        idempotencyKey: String(command.idempotencyKey),
        runId: String(payload.runId ?? ''),
        targetObjectId: command.targetObjectId ?? null,
        target: String(command.target ?? ''),
        dryRun: false,
      });
      return;
    }

    if (event.eventType === 'remediation.compensation.available') {
      // Compensation is exposed for later Saga/Git adapters — not auto-executed here.
      log.info({ eventId: event.id }, 'compensation contract available');
      return;
    }

    if (event.eventType === 'remediation.execution.failed') {
      log.warn({ eventId: event.id }, 'recorded execution failure event');
      return;
    }
  }

  /**
   * @param {import('../../application/ports/out/outbox-repository.js').OutboxEvent} event
   * @param {string} message
   */
  async function escalate(event, message) {
    const incidentId = String(event.aggregateId);
    if (deps.incidents) {
      const incident = await deps.incidents.findById(incidentId);
      if (
        incident &&
        ['PLANNING', 'AWAITING_APPROVAL', 'EXECUTING'].includes(incident.status)
      ) {
        await deps.incidents.save({
          ...incident,
          status: 'ESCALATED',
          updatedAt: deps.clock.nowIso(),
          version: incident.version + 1,
        });
      }
    }
    if (deps.audit) {
      await deps.audit.append({
        incidentId,
        eventType: 'remediation.execution_escalated',
        actorId: null,
        actorLabel: workerId,
        entityType: 'outbox_event',
        entityId: event.id,
        note: `Permanently failed after ${event.attempts} attempts: ${message}`,
        beforeState: { status: event.status },
        afterState: { status: 'FAILED' },
      });
    }
  }
}
