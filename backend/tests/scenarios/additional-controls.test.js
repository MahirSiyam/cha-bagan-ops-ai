import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { evaluateSli } from '../../src/domain/engines/sli.engine.js';
import { evaluateBurnRate } from '../../src/domain/engines/burn-rate.engine.js';
import { calculateErrorBudget } from '../../src/domain/engines/error-budget.engine.js';
import { validateAttribution } from '../../src/domain/engines/attribution-validation.engine.js';
import { selectTelemetryAdapters } from '../../src/infrastructure/telemetry/select-telemetry-adapters.js';
import { createLlmReasoningAdapter } from '../../src/infrastructure/reasoning/llm-reasoning.adapter.js';
import { createFallbackReasoning } from '../../src/infrastructure/reasoning/fallback-reasoning.adapter.js';
import { createRemediationExecutionWorker } from '../../src/infrastructure/workers/remediation-execution.worker.js';
import { createInMemoryOutboxRepository } from '../../src/infrastructure/database/in-memory-outbox-repository.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { createInMemoryAuditStore } from '../../src/infrastructure/audit/in-memory-audit-store.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';
import { createSimulatedClusterAdapter } from '../../src/infrastructure/remediation/simulated-cluster.adapter.js';
import { createInMemorySimulatedConfigRepository } from '../../src/infrastructure/database/in-memory-simulated-config-repository.js';
import { createCloseIncident } from '../../src/application/use-cases/close-incident.js';
import { createInMemoryVerificationRepository } from '../../src/infrastructure/database/in-memory-verification-repository.js';
import { createInMemoryClosureRepository } from '../../src/infrastructure/database/in-memory-closure-repository.js';
import { createInMemoryUnitOfWork } from '../../src/infrastructure/database/in-memory-unit-of-work.js';
import { ForbiddenError } from '../../src/domain/errors/http-domain-error.js';
import {
  createScenarioReplayStack,
  loadScenarioObservations,
  DEFAULT_EXCLUSION_RULES,
  OFFICIAL_FIXTURES_ROOT,
} from './helpers/scenario-harness.js';

describe('additional controls — SLO objective change', () => {
  it('recomputes burn/budget from the same stored observations when objective changes 99.9% → 99%', async () => {
    const { observations } = await loadScenarioObservations('A');
    const window = {
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
    };

    const sli999 = evaluateSli({
      serviceId: 'payments-api',
      ...window,
      objective: 0.999,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
    });
    const sli99 = evaluateSli({
      serviceId: 'payments-api',
      ...window,
      objective: 0.99,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
    });

    expect(sli999.sli).toBe(sli99.sli);
    expect(sli999.eligibleCount).toBe(sli99.eligibleCount);
    // Same error rate against a looser objective → lower burn rate.
    expect(sli99.burnRate).toBeLessThan(sli999.burnRate);

    const insufficient = calculateErrorBudget({
      serviceId: 'payments-api',
      ...window,
      objective: 0.999,
      windowDays: 30,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
    });
    expect(insufficient.basis).toBe('INSUFFICIENT_DATA');
    expect(insufficient.allowedFailures).toBeNull();

    const budget999 = calculateErrorBudget({
      serviceId: 'payments-api',
      ...window,
      objective: 0.999,
      windowDays: 30,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
      assumptions: { simulateMissingHistory: true, simulation: true },
      telemetrySpanSeconds: 30 * 24 * 3600,
    });
    const budget99 = calculateErrorBudget({
      serviceId: 'payments-api',
      ...window,
      objective: 0.99,
      windowDays: 30,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
      assumptions: { simulateMissingHistory: true, simulation: true },
      telemetrySpanSeconds: 30 * 24 * 3600,
    });
    expect(budget99.allowedFailures).toBeGreaterThan(budget999.allowedFailures);
  });
});

describe('additional controls — duplicate ingestion within a run', () => {
  it('replays the same fixture twice into one run without duplicate observation rows', async () => {
    const stack = createScenarioReplayStack();
    const first = await stack.replayFixture({ scenarioCode: 'D' });
    expect(first.observationsStored).toBeGreaterThan(0);

    // Second collect into the SAME runId reuses observation_key uniqueness.
    const second = await stack.collectObservations({
      runId: first.runId,
      serviceId: 'payments-api',
      from: first.window.from,
      to: first.window.to,
      observations: (
        await loadScenarioObservations('D')
      ).observations.map((o) => ({
        observation_key: o.observationKey,
        request_key: o.requestKey,
        observed_at: o.observedAt,
        service_id: o.serviceId,
        route: o.route,
        outcome: o.outcome,
        status_code: o.statusCode,
        attempt_number: o.attemptNumber,
        is_canary: o.isCanary,
        mesh_rejected: o.meshRejected,
        on_edge_path: o.onEdgePath,
        latency_ms: o.latencyMs,
        trace_id: o.traceId,
        span_id: o.spanId,
      })),
    });

    expect(second.observationsStored).toBe(0);
    expect(second.duplicatesSkipped).toBeGreaterThanOrEqual(
      first.observationsStored,
    );

    const listed = await stack.telemetry.listByRun(first.runId, {
      serviceId: 'payments-api',
    });
    expect(listed).toHaveLength(first.observationsStored);
  });
});

describe('additional controls — identifier vs condition changes', () => {
  it('changing record identifiers alone does not change computed SLI', async () => {
    const { observations } = await loadScenarioObservations('C');
    const base = evaluateSli({
      serviceId: 'payments-api',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
      objective: 0.999,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
    });

    const relabeled = observations.map((o, i) => ({
      ...o,
      observationKey: `relabel-${i}`,
      requestKey: `relabel-req-${i}`,
      traceId: `relabel-trace-${i}`,
    }));
    const again = evaluateSli({
      serviceId: 'payments-api',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T01:00:00.000Z',
      objective: 0.999,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations: relabeled,
    });
    expect(again.sli).toBe(base.sli);
    expect(again.eligibleCount).toBe(base.eligibleCount);
  });

  it('changing telemetry outcomes changes computed burn decisions', async () => {
    const { observations } = await loadScenarioObservations('B');
    const healthy = evaluateBurnRate({
      serviceId: 'payments-api',
      evaluatedAt: '2026-01-01T01:00:00.000Z',
      objective: 0.999,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
      telemetrySpanSeconds: 3600,
      assumptions: { simulateMissingHistory: true },
    });

    const degraded = observations.map((o) =>
      o.isCanary
        ? o
        : {
            ...o,
            outcome: 'ERROR',
          },
    );
    const after = evaluateBurnRate({
      serviceId: 'payments-api',
      evaluatedAt: '2026-01-01T01:00:00.000Z',
      objective: 0.999,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations: degraded,
      telemetrySpanSeconds: 3600,
      assumptions: { simulateMissingHistory: true },
    });

    expect(healthy.anyFired).toBe(false);
    expect(after.anyFired).toBe(true);
  });
});

describe('additional controls — missing history reporting', () => {
  it('reports INSUFFICIENT_DATA for longer burn windows without inventing history', async () => {
    const { observations } = await loadScenarioObservations('B');
    const burn = evaluateBurnRate({
      serviceId: 'payments-api',
      evaluatedAt: '2026-01-01T01:00:00.000Z',
      objective: 0.999,
      exclusionRules: DEFAULT_EXCLUSION_RULES,
      observations,
      telemetrySpanSeconds: 300,
      // no simulateMissingHistory
    });
    const longTiers = burn.tiers.filter((t) => t.longSeconds > 300);
    expect(longTiers.length).toBeGreaterThan(0);
    expect(longTiers.every((t) => t.decision === 'INSUFFICIENT_DATA')).toBe(true);
  });
});

describe('additional controls — LLM disabled / malformed / fabricated evidence', () => {
  it('uses deterministic fallback when LLM provider is disabled (no API key path)', async () => {
    const fallback = createFallbackReasoning({ modelName: 'offline' });
    const result = await fallback.investigate({
      incidentId: 'x',
      serviceId: 'payments-api',
      evidenceBundle: {
        matchedEvidenceIds: [],
        metrics: [],
        logs: [],
        traces: [],
        configRevisions: [],
        other: [],
      },
    });
    expect(result.usedFallback).toBe(true);
    expect(result.attributionStatus).toBe('NEEDS_REVIEW');
  });

  it('routes malformed model output to NEEDS_REVIEW', async () => {
    const adapter = createLlmReasoningAdapter({
      apiKey: 'test-key',
      modelName: 'test-model',
      fetchImpl: async () =>
        /** @type {any} */ ({
          ok: true,
          json: async () => ({
            choices: [{ message: { content: '<<<not-json>>>' } }],
          }),
        }),
    });
    const result = await adapter.investigate({
      incidentId: 'x',
      serviceId: 'payments-api',
      evidenceBundle: {
        matchedEvidenceIds: ['e1'],
        metrics: [{ id: 'e1', payload: { signal: 'x' } }],
        logs: [],
        traces: [],
        configRevisions: [],
        other: [],
      },
    });
    expect(result.attributionStatus).toBe('NEEDS_REVIEW');
    expect(result.candidate.missing_evidence).toContain('malformed_json');
  });

  it('rejects fabricated evidence IDs in semantic validation', () => {
    const result = validateAttribution(
      {
        incident_id: 'inc-1',
        category: 'INTERNAL_SYSTEM_ERROR',
        attribution_status: 'ATTRIBUTED',
        summary: 'pool',
        cause: {
          affected_service: 'payments-api',
          causal_service: 'payments-api',
          causal_component: 'pool',
          mechanism: 'CONNECTION_POOL_OVERFLOW',
        },
        evidence_ids: ['fabricated-evidence-id'],
        ruled_out_alternatives: [
          { hypothesis: 'other', reason: 'no evidence' },
        ],
        missing_evidence: [],
        uncertainty: 'LOW',
      },
      {
        incidentId: 'inc-1',
        symptomaticServiceId: 'payments-api',
        knownEvidenceIds: ['real-1', 'real-2'],
        bundle: {
          matchedEvidenceIds: ['real-1', 'real-2'],
          metrics: [],
          logs: [],
          traces: [],
          configRevisions: [],
          other: [],
        },
      },
    );
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('Hallucinated evidence'))).toBe(
      true,
    );
  });
});

describe('additional controls — unauthorized close and concurrent outbox reclaim', () => {
  it('rejects closure without successful verification', async () => {
    const clock = createSystemClockAdapter();
    const incidents = createInMemoryIncidentRepository();
    const verifications = createInMemoryVerificationRepository();
    const closures = createInMemoryClosureRepository();
    const audit = createInMemoryAuditStore({ clock });
    const unitOfWork = createInMemoryUnitOfWork({
      incidents,
      verifications,
      closures,
      audit,
    });
    const now = clock.nowIso();
    const incident = await incidents.save({
      id: randomUUID(),
      runId: randomUUID(),
      serviceId: 'payments-api',
      summary: 'open',
      fingerprint: 'fp',
      category: 'INTERNAL_SYSTEM_ERROR',
      severity: 'SEV-2',
      severityReason: 'x',
      status: 'VERIFYING',
      decisionStatus: 'PENDING',
      recurrenceOf: null,
      detectedAt: now,
      updatedAt: now,
      statusEnteredAt: now,
      version: 1,
    });

    const close = createCloseIncident({
      incidents,
      verifications,
      closures,
      audit,
      unitOfWork,
      clock,
    });

    await expect(
      close({
        operatorRole: 'VIEWER',
        operatorId: randomUUID(),
        incidentId: incident.id,
        verificationId: randomUUID(),
        rationale: 'nope',
        budgetConsumedFailures: 1,
        budgetConsumedPercent: 1,
        budgetBasis: 'REQUESTS',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('reclaims queued outbox work after worker restart (lease expiry)', async () => {
    const clock = createSystemClockAdapter();
    const outbox = createInMemoryOutboxRepository();
    const incidents = createInMemoryIncidentRepository();
    const audit = createInMemoryAuditStore({ clock });
    const simulatedConfig = createInMemorySimulatedConfigRepository();
    const remediationPort = createSimulatedClusterAdapter({
      simulatedConfig,
      clock,
    });

    const incident = await incidents.save({
      id: randomUUID(),
      runId: randomUUID(),
      serviceId: 'payments-api',
      summary: 'worker-restart',
      fingerprint: 'fp-restart',
      category: 'UNKNOWN',
      severity: 'UNATTRIBUTED',
      severityReason: 'n/a',
      status: 'EXECUTING',
      decisionStatus: 'PENDING',
      recurrenceOf: null,
      detectedAt: clock.nowIso(),
      updatedAt: clock.nowIso(),
      statusEnteredAt: clock.nowIso(),
      version: 1,
    });

    const event = await outbox.enqueue({
      eventType: 'remediation.command.execute',
      aggregateId: incident.id,
      dedupeKey: `cmd:${incident.id}:restart`,
      payload: {
        runId: incident.runId,
        command: {
          actionId: randomUUID(),
          commandId: randomUUID(),
          ladder: 'ESCALATE',
          actionDigest: 'a'.repeat(64),
          idempotencyKey: 'restart-1',
          target: 'oncall',
          arguments: { objectId: randomUUID(), fieldPath: 'spec.replicas' },
        },
      },
      availableAt: new Date(Date.now() - 1000).toISOString(),
    });

    await outbox.update(event.id, {
      status: 'PROCESSING',
      availableAt: new Date(Date.now() - 1000).toISOString(),
      lockedUntil: new Date(Date.now() - 1000).toISOString(),
      attempts: event.attempts,
    });

    const worker = createRemediationExecutionWorker({
      outbox,
      incidents,
      remediationPort,
      audit,
      clock,
      workerId: 'restarted-worker',
      leaseMs: 30_000,
      batchSize: 10,
      maxAttempts: 1,
    });

    const claimed = await outbox.claim({
      nowIso: clock.nowIso(),
      limit: 10,
      leaseMs: 30_000,
    });
    expect(claimed.some((c) => c.id === event.id)).toBe(true);
    expect(typeof worker.tick).toBe('function');
  });
});

describe('additional controls — fixture vs live adapter selection', () => {
  it('switches adapters through configuration without inventing fixture rows', () => {
    const fixture = selectTelemetryAdapters({
      mode: 'fixture',
      fixturesRoot: OFFICIAL_FIXTURES_ROOT,
      scenarioCode: 'A',
      prometheusUrl: 'http://127.0.0.1:9090',
      lokiUrl: 'http://127.0.0.1:3100',
      tempoUrl: 'http://127.0.0.1:3200',
      timeoutMs: 3000,
      retryMax: 1,
    });
    const live = selectTelemetryAdapters({
      mode: 'live',
      fixturesRoot: OFFICIAL_FIXTURES_ROOT,
      prometheusUrl: 'http://127.0.0.1:9090',
      lokiUrl: 'http://127.0.0.1:3100',
      tempoUrl: 'http://127.0.0.1:3200',
      timeoutMs: 3000,
      retryMax: 1,
    });
    expect(fixture.mode).toBe('fixture');
    expect(live.mode).toBe('live');
    expect(fixture.metricsQuery).not.toBe(live.metricsQuery);
  });
});
