import { describe, expect, it } from 'vitest';
import {
  correlateByTraceId,
  correlateByRequestId,
  correlateByExemplar,
  correlateByNormalizedLabels,
  correlateByTemporalProximity,
  correlateByDependency,
  runCorrelationStrategies,
  extractExemplarTraceId,
} from '../../src/domain/engines/evidence-correlation-strategies.engine.js';
import { detectOrphanClientSpans } from '../../src/domain/engines/orphan-client-span.engine.js';
import { buildEvidenceGraph } from '../../src/domain/engines/evidence-graph.engine.js';
import { assessEvidenceCompleteness } from '../../src/domain/engines/evidence-completeness.engine.js';
import { planEvidenceQueries } from '../../src/domain/engines/evidence-query-plan.engine.js';
import {
  authorizeQuery,
  createQueryBudgetState,
  queryFingerprint,
  recordQueryExecution,
} from '../../src/domain/policies/evidence-query-budget.policy.js';
import {
  normalizeEvidenceLabels,
  resolveServiceIdentity,
} from '../../src/domain/policies/evidence-label-normalization.policy.js';
import { createRunEvidenceCorrelation } from '../../src/application/use-cases/run-evidence-correlation.js';
import { createInMemoryEvidenceInvestigationRepository } from '../../src/infrastructure/database/in-memory-evidence-investigation-repository.js';
import { createInMemoryEvidenceRepository } from '../../src/infrastructure/database/in-memory-evidence-repository.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { evidenceBundleContractSchema } from '../../src/interfaces/http/validation/evidence-correlation-schemas.js';

const windowStart = '2026-05-01T10:00:00.000Z';
const windowEnd = '2026-05-01T10:15:00.000Z';

describe('R9 evidence correlation strategies', () => {
  it('matches exact trace IDs and detects missing parents', () => {
    const { edges, gaps } = correlateByTraceId([
      {
        id: 'a',
        kind: 'TRACE',
        serviceId: 'payments-api',
        observedAt: '2026-05-01T10:05:00.000Z',
        traceId: 't1',
        spanId: 's2',
        payload: { parentSpanId: 's1' },
        labels: { parent_span_id: 's1' },
      },
      {
        id: 'b',
        kind: 'LOG',
        serviceId: 'payments-api',
        observedAt: '2026-05-01T10:05:01.000Z',
        traceId: 't1',
        payload: {},
      },
    ]);
    expect(edges.some((e) => e.relationshipType === 'SAME_TRACE')).toBe(true);
    expect(gaps.some((g) => g.gapType === 'MISSING_PARENT_SPAN')).toBe(true);
  });

  it('correlates by request id without collapsing retries into the same observation identity', () => {
    const { edges } = correlateByRequestId(
      [
        {
          id: 'm1',
          kind: 'METRIC',
          serviceId: 'payments-api',
          requestKey: 'req-1',
          observedAt: '2026-05-01T10:05:00.000Z',
          payload: {},
        },
        {
          id: 'l1',
          kind: 'LOG',
          serviceId: 'payments-api',
          requestKey: 'req-1',
          observedAt: '2026-05-01T10:05:01.000Z',
          payload: { attempt: 2 },
        },
      ],
      [{ id: 'obs-1', requestKey: 'req-1', attemptNumber: 1 }],
    );
    expect(edges.some((e) => e.relationshipType === 'SAME_REQUEST')).toBe(true);
  });

  it('correlates exemplars and records missing traces without inventing ids', () => {
    const metric = {
      id: 'm-ex',
      kind: 'METRIC',
      serviceId: 'payments-api',
      observedAt: '2026-05-01T10:05:00.000Z',
      payload: {
        samples: [{ value: 1, exemplar: { traceId: 'trace-missing' } }],
      },
    };
    expect(extractExemplarTraceId(metric)).toBe('trace-missing');
    const { gaps, edges } = correlateByExemplar([metric]);
    expect(gaps.some((g) => g.gapType === 'MISSING_TRACE')).toBe(true);
    expect(edges.every((e) => e.details?.exemplarTraceId !== 'invented')).toBe(true);

    const withTrace = correlateByExemplar([
      metric,
      {
        id: 'tr',
        kind: 'TRACE',
        serviceId: 'payments-api',
        observedAt: '2026-05-01T10:05:00.000Z',
        traceId: 'trace-missing',
        payload: { spans: [] },
      },
    ]);
    expect(
      withTrace.edges.some((e) => e.relationshipType === 'EXEMPLAR_REFERENCES'),
    ).toBe(true);
  });

  it('normalizes labels and refuses fuzzy service identity', () => {
    const labels = normalizeEvidenceLabels({
      'service.name': 'payments-api',
      'http.route': '/pay',
      'x-request-id': 'r1',
    });
    expect(labels.serviceId).toBe('payments-api');
    expect(labels.route).toBe('/pay');
    expect(labels.requestId).toBe('r1');

    const ambiguous = resolveServiceIdentity('fx-rates', [
      'fx-rates-service',
      'fx-rates-cache',
    ]);
    expect(ambiguous.status).toBe('AMBIGUOUS');
    expect(ambiguous.gapType).toBe('AMBIGUOUS_SERVICE_IDENTITY');
  });

  it('keeps temporal joins as candidate associations without causal claims', () => {
    const { edges } = correlateByTemporalProximity([
      {
        id: 'a',
        kind: 'LOG',
        serviceId: 'payments-api',
        observedAt: '2026-05-01T10:05:00.000Z',
        payload: {},
      },
      {
        id: 'b',
        kind: 'METRIC',
        serviceId: 'payments-api',
        observedAt: '2026-05-01T10:05:02.000Z',
        payload: {},
      },
    ]);
    expect(edges.every((e) => e.validationStatus === 'CANDIDATE')).toBe(true);
    expect(edges.every((e) => e.causalClaim === false)).toBe(true);
  });

  it('respects dependency direction on the edge path', () => {
    const { edges } = correlateByDependency(
      [
        {
          id: 'p',
          kind: 'LOG',
          serviceId: 'payments-api',
          observedAt: '2026-05-01T10:05:00.000Z',
          payload: {},
        },
        {
          id: 'l',
          kind: 'LOG',
          serviceId: 'ledger-service',
          observedAt: '2026-05-01T10:05:00.000Z',
          payload: {},
        },
      ],
      [{ callerId: 'payments-api', calleeId: 'ledger-service' }],
    );
    expect(
      edges.some(
        (e) =>
          e.relationshipType === 'DEPENDS_ON' &&
          e.sourceNodeId === 'service:payments-api' &&
          e.targetNodeId === 'service:ledger-service',
      ),
    ).toBe(true);
  });

  it('handles orphan CLIENT spans without fabricating SERVER spans', () => {
    const findings = detectOrphanClientSpans({
      evidence: [
        {
          id: 'tr1',
          kind: 'TRACE',
          serviceId: 'payments-api',
          observedAt: '2026-05-01T10:05:00.000Z',
          traceId: 't-orphan',
          payload: {
            spans: [
              {
                spanId: 'c1',
                kind: 'CLIENT',
                serviceId: 'payments-api',
                peerService: 'ledger-service',
                httpStatus: 503,
                traceId: 't-orphan',
              },
            ],
          },
        },
      ],
      overflowMetricEvidenceIds: ['m-overflow'],
      responseFlagsSupportRejection: true,
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].gap.gapType).toBe('MISSING_SERVER_SPAN');
    expect(findings[0].gap.details.neverFabricateServerSpan).toBe(true);
    expect(findings[0].possibleExplanations.length).toBeGreaterThan(0);
  });

  it('builds an evidence graph separating verified and candidate edges', () => {
    const strategies = runCorrelationStrategies({
      evidence: [
        {
          id: 'a',
          kind: 'LOG',
          serviceId: 'payments-api',
          observedAt: '2026-05-01T10:05:00.000Z',
          traceId: 't1',
          requestKey: 'r1',
          payload: {},
        },
        {
          id: 'b',
          kind: 'TRACE',
          serviceId: 'payments-api',
          observedAt: '2026-05-01T10:05:01.000Z',
          traceId: 't1',
          requestKey: 'r1',
          payload: { spans: [] },
        },
      ],
      topology: [{ callerId: 'payments-api', calleeId: 'ledger-service' }],
    });
    const graph = buildEvidenceGraph({
      incidentId: 'inc-1',
      serviceId: 'payments-api',
      evidence: [
        {
          id: 'a',
          kind: 'LOG',
          serviceId: 'payments-api',
          observedAt: '2026-05-01T10:05:00.000Z',
          traceId: 't1',
          payload: {},
        },
      ],
      relationships: strategies.edges,
      gaps: strategies.gaps,
    });
    expect(graph.nodes.some((n) => n.type === 'INCIDENT')).toBe(true);
    expect(graph.edges.every((e) => typeof e.causalClaim === 'boolean')).toBe(true);
  });

  it('assesses completeness and budget exhaustion', () => {
    const partial = assessEvidenceCompleteness({
      evidence: [
        {
          id: 'r1',
          kind: 'REQUEST',
          serviceId: 'payments-api',
          observedAt: windowStart,
          payload: {},
        },
      ],
      gaps: [
        {
          gapType: 'MISSING_TRACE',
          affectedEvidenceIds: [],
          reason: 'no trace',
          attributionImpact: 'DEGRADING',
        },
      ],
      requireTrace: true,
      queryBudget: { executedQueries: 2, remainingQueries: 0, budgetExhausted: true },
      plannedQueryCount: 4,
    });
    expect(['PARTIAL', 'INSUFFICIENT']).toContain(partial.status);

    const insufficient = assessEvidenceCompleteness({
      evidence: [],
      gaps: [],
      sourceAvailability: { metrics: false, logs: false, traces: false },
    });
    expect(insufficient.status).toBe('INSUFFICIENT');
  });

  it('plans scoped queries and enforces query budget + dedupe', () => {
    const { plans } = planEvidenceQueries({
      serviceId: 'payments-api',
      windowStart,
      windowEnd,
      dependencyServiceIds: ['ledger-service'],
      traceIds: ['abc'],
      maxQueries: 10,
    });
    expect(plans.some((p) => p.signalType === 'METRIC')).toBe(true);
    expect(plans.some((p) => p.signalType === 'TRACE' && p.traceId === 'abc')).toBe(
      true,
    );
    expect(plans.length).toBeLessThanOrEqual(10);

    let budget = createQueryBudgetState({ maxQueriesPerIncident: 2 });
    const fp1 = queryFingerprint({
      signalType: 'METRIC',
      expression: 'x',
      windowStart,
      windowEnd,
      serviceId: 'payments-api',
    });
    expect(authorizeQuery(budget, fp1).allowed).toBe(true);
    budget = recordQueryExecution(budget, fp1);
    expect(authorizeQuery(budget, fp1).duplicate).toBe(true);
    budget = recordQueryExecution(
      budget,
      queryFingerprint({
        signalType: 'LOG',
        expression: 'y',
        windowStart,
        windowEnd,
        serviceId: 'payments-api',
      }),
    );
    const denied = authorizeQuery(
      budget,
      queryFingerprint({
        signalType: 'TRACE',
        expression: 'z',
        windowStart,
        windowEnd,
        serviceId: 'payments-api',
      }),
    );
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe('QUERY_BUDGET_EXHAUSTED');
  });

  it('correlates normalized labels while preserving client/server distinction in key', () => {
    const { edges } = correlateByNormalizedLabels([
      {
        id: 'c',
        kind: 'TRACE',
        serviceId: 'payments-api',
        observedAt: windowStart,
        payload: {},
        labels: {
          'service.name': 'payments-api',
          'http.route': '/pay',
          'span.kind': 'CLIENT',
        },
      },
      {
        id: 's',
        kind: 'TRACE',
        serviceId: 'payments-api',
        observedAt: windowStart,
        payload: {},
        labels: {
          'service.name': 'payments-api',
          'http.route': '/pay',
          'span.kind': 'SERVER',
        },
      },
    ]);
    // Different span kinds → different label keys → no forced merge.
    expect(edges).toHaveLength(0);
  });
});

describe('R9 runEvidenceCorrelation use case', () => {
  it('persists investigation, queries, gaps and a validated bundle contract', async () => {
    const incidents = createInMemoryIncidentRepository();
    const evidence = createInMemoryEvidenceRepository();
    const investigations = createInMemoryEvidenceInvestigationRepository();
    const clock = { nowIso: () => '2026-05-01T10:20:00.000Z' };

    await incidents.save({
      id: '11111111-1111-4111-8111-111111111111',
      runId: '22222222-2222-4222-8222-222222222222',
      serviceId: 'payments-api',
      summary: 'test',
      fingerprint: 'fp',
      category: 'UNKNOWN',
      severity: 'UNATTRIBUTED',
      severityReason: 'n/a',
      status: 'DETECTED',
      decisionStatus: 'PENDING',
      recurrenceOf: null,
      detectedAt: '2026-05-01T10:10:00.000Z',
      updatedAt: '2026-05-01T10:10:00.000Z',
      statusEnteredAt: '2026-05-01T10:10:00.000Z',
      version: 1,
    });

    await evidence.append({
      runId: '22222222-2222-4222-8222-222222222222',
      kind: 'REQUEST',
      source: 'fixture',
      sourceKey: 'req-1',
      serviceId: 'payments-api',
      observedAt: '2026-05-01T10:05:00.000Z',
      windowStart: windowStart,
      windowEnd: windowEnd,
      traceId: 'trace-1',
      spanId: null,
      requestKey: 'req-1',
      queryLocator: {},
      payload: { observationCount: 1 },
      contentDigest: 'd1',
    });

    const run = createRunEvidenceCorrelation({
      incidents,
      evidence,
      investigations,
      metricsQuery: {
        async query() {
          return {
            metricName: 'http_requests_total',
            samples: [
              {
                timestamp: '2026-05-01T10:05:00.000Z',
                value: 1,
                exemplar: { traceId: 'trace-1' },
              },
            ],
          };
        },
      },
      logQuery: {
        async query() {
          return {
            entries: [
              {
                timestamp: '2026-05-01T10:05:00.000Z',
                level: 'error',
                message: 'overflow',
                fields: { trace_id: 'trace-1', request_id: 'req-1' },
              },
            ],
          };
        },
      },
      traceQuery: {
        async query() {
          return {
            traceId: 'trace-1',
            spans: [
              {
                spanId: 'c1',
                kind: 'CLIENT',
                name: 'POST /ledger',
                service: 'payments-api',
                startTime: '2026-05-01T10:05:00.000Z',
                durationMs: 12,
                status: 'ERROR',
              },
            ],
          };
        },
      },
      clock,
      budgetConfig: { maxQueriesPerIncident: 8 },
    });

    const result = await run({
      incidentId: '11111111-1111-4111-8111-111111111111',
      windowStart,
      windowEnd,
      traceIds: ['trace-1'],
      requestIds: ['req-1'],
    });

    expect(result.investigation.status).toMatch(/COMPLETED|BUDGET_EXHAUSTED/);
    expect(result.queries.length).toBeGreaterThan(0);
    expect(result.bundle).toBeTruthy();
    expect(result.graph.nodes.length).toBeGreaterThan(0);
    const parsed = evidenceBundleContractSchema.safeParse(result.contract);
    expect(parsed.success).toBe(true);
  });

  it('isolates backend failures and continues with stored evidence', async () => {
    const incidents = createInMemoryIncidentRepository();
    const evidence = createInMemoryEvidenceRepository();
    const investigations = createInMemoryEvidenceInvestigationRepository();

    await incidents.save({
      id: '33333333-3333-4333-8333-333333333333',
      runId: '44444444-4444-4444-8444-444444444444',
      serviceId: 'payments-api',
      summary: 'test',
      fingerprint: 'fp2',
      category: 'UNKNOWN',
      severity: 'UNATTRIBUTED',
      severityReason: 'n/a',
      status: 'DETECTED',
      decisionStatus: 'PENDING',
      recurrenceOf: null,
      detectedAt: '2026-05-01T10:10:00.000Z',
      updatedAt: '2026-05-01T10:10:00.000Z',
      statusEnteredAt: '2026-05-01T10:10:00.000Z',
      version: 1,
    });

    await evidence.append({
      runId: '44444444-4444-4444-8444-444444444444',
      kind: 'REQUEST',
      source: 'fixture',
      sourceKey: 'req-2',
      serviceId: 'payments-api',
      observedAt: '2026-05-01T10:05:00.000Z',
      windowStart,
      windowEnd,
      traceId: null,
      spanId: null,
      requestKey: 'req-2',
      queryLocator: {},
      payload: {},
      contentDigest: 'd2',
    });

    const run = createRunEvidenceCorrelation({
      incidents,
      evidence,
      investigations,
      metricsQuery: {
        async query() {
          throw new Error('prometheus down');
        },
      },
      logQuery: {
        async query() {
          throw new Error('loki down');
        },
      },
      traceQuery: {
        async query() {
          throw new Error('tempo down');
        },
      },
      clock: { nowIso: () => '2026-05-01T10:20:00.000Z' },
      budgetConfig: { maxQueriesPerIncident: 6 },
    });

    const result = await run({
      incidentId: '33333333-3333-4333-8333-333333333333',
      windowStart,
      windowEnd,
      skipLiveQueries: false,
    });

    expect(result.queries.some((q) => q.status === 'FAILED')).toBe(true);
    expect(result.gaps.some((g) => g.gapType === 'TELEMETRY_SOURCE_UNAVAILABLE')).toBe(
      true,
    );
    expect(result.bundle.status).toMatch(/PARTIAL|INSUFFICIENT|COMPLETE/);
  });
});
