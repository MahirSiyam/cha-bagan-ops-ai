import { describe, expect, it } from 'vitest';
import { createNoopIncidentCommand } from '../../src/application/use-cases/noop-incident-command.js';
import { createSystemClock } from '../../src/infrastructure/clock/system-clock.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { createInMemoryUnitOfWork } from '../../src/infrastructure/database/in-memory-unit-of-work.js';
import { createInMemoryAuditStore } from '../../src/infrastructure/audit/in-memory-audit-store.js';
import { createStubMetricsQuery } from '../../src/infrastructure/telemetry/stub-metrics-query.js';
import { createStubLogQuery } from '../../src/infrastructure/telemetry/stub-log-query.js';
import { createStubTraceQuery } from '../../src/infrastructure/telemetry/stub-trace-query.js';
import { createStubChangeEvent } from '../../src/infrastructure/change-events/stub-change-event.js';
import { createStubReasoning } from '../../src/infrastructure/reasoning/stub-reasoning.js';
import { createStubRemediation } from '../../src/infrastructure/remediation/stub-remediation.js';
import { createStubNotification } from '../../src/infrastructure/notifications/stub-notification.js';

describe('input port runtime contracts', () => {
  it('IncidentCommand accepts a command and returns a result shape', async () => {
    const command = createNoopIncidentCommand();
    const result = await command({
      incidentId: 'inc-contract',
      type: 'noop',
      payload: {},
    });
    expect(result).toMatchObject({
      incidentId: 'inc-contract',
      status: expect.any(String),
    });
  });
});

describe('output port runtime contracts', () => {
  const clock = createSystemClock();

  it('Clock exposes now and nowIso', () => {
    expect(typeof clock.now).toBe('function');
    expect(typeof clock.nowIso).toBe('function');
    expect(clock.now()).toBeInstanceOf(Date);
    expect(clock.nowIso()).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('MetricsQuery / LogQuery / TraceQuery expose query', async () => {
    const metrics = createStubMetricsQuery();
    const logs = createStubLogQuery();
    const traces = createStubTraceQuery();
    expect(typeof metrics.query).toBe('function');
    expect(typeof logs.query).toBe('function');
    expect(typeof traces.query).toBe('function');
    await expect(
      metrics.query({
        service: 'api',
        from: clock.nowIso(),
        to: clock.nowIso(),
      }),
    ).resolves.toMatchObject({ samples: expect.any(Array) });
  });

  it('ChangeEvent, Reasoning, Remediation, Notification contracts', async () => {
    const changes = createStubChangeEvent();
    const reasoning = createStubReasoning();
    const remediation = createStubRemediation();
    const notification = createStubNotification();

    await expect(
      changes.listChanges({
        service: 'api',
        from: clock.nowIso(),
        to: clock.nowIso(),
      }),
    ).resolves.toEqual([]);

    await expect(reasoning.propose({ prompt: 'test' })).resolves.toMatchObject({
      hypotheses: expect.any(Array),
    });

    await expect(
      reasoning.investigate({
        incidentId: 'inc-contract',
        serviceId: 'payments-api',
        evidenceBundle: {
          serviceId: 'payments-api',
          windowStart: clock.nowIso(),
          windowEnd: clock.nowIso(),
          metrics: [],
          logs: [],
          traces: [],
          configRevisions: [],
          controllerStates: [],
          other: [],
          matchedEvidenceIds: [],
          rejectedEvidenceIds: [],
          warnings: [],
          topology: { serviceId: 'payments-api', edges: [], relatedServices: [] },
        },
      }),
    ).resolves.toMatchObject({
      attributionStatus: expect.any(String),
      candidate: expect.any(Object),
      inputDigest: expect.any(String),
    });

    await expect(
      remediation.execute({ actionId: 'a1', type: 'noop', params: {} }),
    ).resolves.toMatchObject({ actionId: 'a1' });

    await expect(
      remediation.compensate({ actionId: 'a1', type: 'noop', params: {} }),
    ).resolves.toMatchObject({ status: 'compensated' });

    await expect(
      notification.send({
        channel: 'ops',
        subject: 't',
        body: 'b',
      }),
    ).resolves.toMatchObject({ status: expect.any(String) });
  });

  it('IncidentRepository, AuditStore, UnitOfWork contracts', async () => {
    const incidents = createInMemoryIncidentRepository();
    const audit = createInMemoryAuditStore({ clock });
    const uow = createInMemoryUnitOfWork({ incidents, audit });

    const saved = await incidents.save({
      id: 'inc-1',
      runId: 'run-1',
      serviceId: 'payments-api',
      summary: 'init',
      fingerprint: 'fp-1',
      category: 'UNKNOWN',
      severity: 'UNATTRIBUTED',
      severityReason: 'Pending',
      status: 'DETECTED',
      decisionStatus: 'PENDING',
      recurrenceOf: null,
      detectedAt: clock.nowIso(),
      updatedAt: clock.nowIso(),
      statusEnteredAt: clock.nowIso(),
      version: 1,
    });
    expect(saved.id).toBe('inc-1');
    await expect(incidents.findById('inc-1')).resolves.toMatchObject({ id: 'inc-1' });

    const record = await audit.append({
      eventType: 'incident.saved',
      incidentId: 'inc-1',
      actorId: null,
      actorLabel: 'system',
      entityType: 'incident',
      entityId: 'inc-1',
      note: 'saved',
      beforeState: null,
      afterState: { ok: true },
    });
    expect(record.id).toBeTruthy();

    const result = await uow.run(async (ctx) => {
      expect(typeof ctx.incidents.findById).toBe('function');
      expect(typeof ctx.audit.append).toBe('function');
      return 'ok';
    });
    expect(result).toBe('ok');
  });
});
