import { describe, expect, it } from 'vitest';
import { calculateRetryAmplification } from '../../src/domain/engines/retry-amplification.engine.js';
import { assessBlastRadius } from '../../src/domain/engines/blast-radius.engine.js';
import { determineSeverity } from '../../src/domain/engines/severity.engine.js';
import {
  areNearIdenticalButDistinct,
  buildEvidenceScopedDependencyGraph,
} from '../../src/domain/engines/dependency-graph.js';
import { createAssessBlastRadius } from '../../src/application/use-cases/assess-blast-radius.js';
import { createDetermineSeverity } from '../../src/application/use-cases/determine-severity.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { createInMemoryTelemetryRepository } from '../../src/infrastructure/database/in-memory-telemetry-repository.js';
import { createInMemoryBlastRadiusRepository } from '../../src/infrastructure/database/in-memory-blast-radius-repository.js';
import { createInMemoryAttributionRepository } from '../../src/infrastructure/database/in-memory-attribution-repository.js';
import { createInMemoryAuditStore } from '../../src/infrastructure/audit/in-memory-audit-store.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';

describe('retry amplification formula', () => {
  it('computes load amplification as total / (total - retries) distinct from attempts/failed', () => {
    const result = calculateRetryAmplification({
      observations: [
        {
          requestKey: 'r1',
          attemptNumber: 1,
          outcome: 'FAILURE',
          onEdgePath: true,
          serviceId: 'payments-api',
        },
        {
          requestKey: 'r1',
          attemptNumber: 2,
          outcome: 'FAILURE',
          onEdgePath: true,
          serviceId: 'payments-api',
        },
        {
          requestKey: 'r1',
          attemptNumber: 3,
          outcome: 'SUCCESS',
          onEdgePath: true,
          serviceId: 'payments-api',
        },
        {
          requestKey: 'r2',
          attemptNumber: 1,
          outcome: 'SUCCESS',
          onEdgePath: true,
          serviceId: 'payments-api',
        },
      ],
    });

    expect(result.totalAttempts).toBe(4);
    expect(result.retryAttempts).toBe(2);
    expect(result.originalRequests).toBe(2);
    expect(result.loadAmplification).toBeCloseTo(4 / (4 - 2), 6);
    expect(result.attemptsPerFailedRequest).not.toBe(result.loadAmplification);
    expect(result.userFailedRequests).toBe(1);
    expect(result.attemptsPerFailedRequest).toBeCloseTo(4 / 1, 6);
  });
});

describe('dependency graph near-identical names', () => {
  it('detects fx-rates-service vs fx-rates-cache as near-identical but distinct', () => {
    expect(areNearIdenticalButDistinct('fx-rates-service', 'fx-rates-cache')).toBe(
      true,
    );
  });

  it('does not widen graph to near-identical services without evidence', () => {
    const graph = buildEvidenceScopedDependencyGraph({
      symptomaticServiceId: 'fx-rates-service',
      evidenceServiceIds: ['fx-rates-service'],
      observedEdges: [],
    });
    expect(graph.nodes).toEqual(['fx-rates-service']);
    expect(graph.nodes).not.toContain('fx-rates-cache');
  });
});

describe('blast radius scenarios', () => {
  it('scopes isolated pod failure without widening by team', () => {
    const result = assessBlastRadius({
      symptomaticServiceId: 'payments-api',
      attribution: {
        causalServiceId: 'payments-api',
        causalComponent: 'pod/payments-api-7f9c',
        causeType: 'POD',
        status: 'PROPOSED',
      },
      observations: [
        {
          serviceId: 'payments-api',
          route: '/v1/pay',
          pod: 'payments-api-7f9c',
          journey: 'checkout',
          requestKey: 'a',
          attemptNumber: 1,
          outcome: 'FAILURE',
          onEdgePath: true,
        },
        {
          serviceId: 'payments-api',
          route: '/v1/pay',
          pod: 'payments-api-7f9c',
          journey: 'checkout',
          requestKey: 'b',
          attemptNumber: 1,
          outcome: 'FAILURE',
          onEdgePath: true,
        },
        // Healthy sibling pod — no failure, should not appear in affectedPods
        {
          serviceId: 'payments-api',
          route: '/v1/pay',
          pod: 'payments-api-healthy',
          requestKey: 'c',
          attemptNumber: 1,
          outcome: 'SUCCESS',
          onEdgePath: true,
        },
      ],
      evidenceServiceIds: ['payments-api'],
    });

    expect(result.affectedPods).toEqual(['payments-api-7f9c']);
    expect(result.affectedServices).toEqual(['payments-api']);
    expect(result.owningTeams).toEqual(['TEAM-PAYMENTS']);
    // Same team platform services must not be pulled in by team membership.
    expect(result.affectedServices).not.toContain('notification-service');
  });

  it('scopes canary failure to canary subset', () => {
    const result = assessBlastRadius({
      symptomaticServiceId: 'payments-api',
      attribution: {
        causalServiceId: 'payments-api',
        causalComponent: 'canary',
        causeType: 'CANARY',
        status: 'PROPOSED',
      },
      observations: [
        {
          serviceId: 'payments-api',
          route: '/v1/pay',
          pod: 'payments-api-canary-1',
          journey: 'checkout-canary',
          requestKey: 'c1',
          attemptNumber: 1,
          outcome: 'FAILURE',
          onEdgePath: true,
          isCanary: true,
        },
        {
          serviceId: 'payments-api',
          route: '/v1/pay',
          pod: 'payments-api-stable-1',
          journey: 'checkout',
          requestKey: 's1',
          attemptNumber: 1,
          outcome: 'SUCCESS',
          onEdgePath: true,
          isCanary: false,
        },
      ],
      evidenceServiceIds: ['payments-api'],
    });

    expect(result.affectedPods).toEqual(['payments-api-canary-1']);
    expect(result.affectedJourneys).toContain('checkout-canary');
  });

  it('attributes internal-service failure with evidence-scoped dependency only', () => {
    const result = assessBlastRadius({
      symptomaticServiceId: 'payments-api',
      attribution: {
        causalServiceId: 'ledger-service',
        causalComponent: 'ledger-core',
        causeType: 'DEPENDENCY',
        status: 'PROPOSED',
      },
      observations: [
        {
          serviceId: 'payments-api',
          route: '/v1/pay',
          journey: 'checkout',
          requestKey: 'p1',
          attemptNumber: 1,
          outcome: 'FAILURE',
          onEdgePath: true,
          callerServiceId: 'payments-api',
          calleeServiceId: 'ledger-service',
        },
        {
          serviceId: 'ledger-service',
          route: '/internal/post',
          requestKey: 'p1',
          attemptNumber: 1,
          outcome: 'FAILURE',
          onEdgePath: false,
          callerServiceId: 'payments-api',
          calleeServiceId: 'ledger-service',
        },
      ],
      evidenceServiceIds: ['payments-api', 'ledger-service'],
      observedEdges: [{ callerId: 'payments-api', calleeId: 'ledger-service' }],
    });

    expect(result.causalServiceId).toBe('ledger-service');
    expect(result.affectedServices).toEqual(
      expect.arrayContaining(['payments-api', 'ledger-service']),
    );
    expect(result.affectedServices).not.toContain('kyc-service');
    expect(result.affectedServices).not.toContain('fx-rates-service');
  });

  it('refuses near-identical service name expansion for fx-rates', () => {
    const result = assessBlastRadius({
      symptomaticServiceId: 'fx-rates-service',
      observations: [
        {
          serviceId: 'fx-rates-service',
          route: '/rates',
          requestKey: 'f1',
          attemptNumber: 1,
          outcome: 'FAILURE',
          onEdgePath: true,
        },
      ],
      evidenceServiceIds: ['fx-rates-service'],
    });

    expect(result.affectedServices).toEqual(['fx-rates-service']);
    expect(result.affectedServices).not.toContain('fx-rates-cache');
  });
});

describe('severity engine', () => {
  const baseBlast = assessBlastRadius({
    symptomaticServiceId: 'payments-api',
    attribution: {
      causalServiceId: 'payments-api',
      causalComponent: 'pod/x',
      causeType: 'POD',
      status: 'PROPOSED',
    },
    observations: [
      {
        serviceId: 'payments-api',
        route: '/v1/pay',
        pod: 'pod-a',
        requestKey: 'r1',
        attemptNumber: 1,
        outcome: 'FAILURE',
        onEdgePath: true,
      },
    ],
    evidenceServiceIds: ['payments-api'],
  });

  it('assigns SEV-1 when user-visible impact crosses burn threshold', () => {
    const sev = determineSeverity({
      blastRadius: baseBlast,
      burnEvaluation: { anyFired: true, tiers: [{ tier: 1, decision: 'FIRED' }] },
      attribution: {
        status: 'PROPOSED',
        causeType: 'POD',
        causalServiceId: 'payments-api',
      },
    });
    expect(sev.severity).toBe('SEV-1');
    expect(sev.impact.userFailedRequests).toBeGreaterThan(0);
  });

  it('assigns SEV-2 for confined pod / canary / internal dependency', () => {
    const sev = determineSeverity({
      blastRadius: baseBlast,
      burnEvaluation: { anyFired: false, tiers: [] },
      attribution: {
        status: 'PROPOSED',
        causeType: 'POD',
        causalServiceId: 'payments-api',
      },
    });
    expect(sev.severity).toBe('SEV-2');
  });

  it('assigns SEV-3 for config anomaly without user-visible impact', () => {
    const noImpact = assessBlastRadius({
      symptomaticServiceId: 'payments-api',
      attribution: {
        causalServiceId: 'ledger-service',
        causalComponent: 'DestinationRule',
        causeType: 'CONFIGURATION',
        status: 'PROPOSED',
      },
      observations: [
        {
          serviceId: 'payments-api',
          requestKey: 'ok',
          attemptNumber: 1,
          outcome: 'SUCCESS',
          onEdgePath: true,
        },
      ],
      evidenceServiceIds: ['payments-api', 'ledger-service'],
    });
    const sev = determineSeverity({
      blastRadius: noImpact,
      burnEvaluation: { anyFired: false },
      attribution: {
        status: 'PROPOSED',
        causeType: 'CONFIGURATION',
        causalServiceId: 'ledger-service',
      },
      hasConfigAnomaly: true,
    });
    expect(sev.severity).toBe('SEV-3');
  });

  it('preserves impact under UNATTRIBUTED when attribution is missing', () => {
    const sev = determineSeverity({
      blastRadius: baseBlast,
      burnEvaluation: { anyFired: false },
      attribution: null,
    });
    expect(sev.severity).toBe('UNATTRIBUTED');
    expect(sev.impact.userFailedRequests).toBeGreaterThan(0);
    expect(sev.attributionAvailable).toBe(false);
  });

  it('never assigns SEV-1 from error volume alone without burn fire', () => {
    const highVolume = assessBlastRadius({
      symptomaticServiceId: 'payments-api',
      attribution: {
        causalServiceId: 'payments-api',
        causeType: 'UNKNOWN',
        status: 'PROPOSED',
      },
      observations: Array.from({ length: 50 }, (_, i) => ({
        serviceId: 'payments-api',
        route: '/v1/pay',
        pod: 'pod-a',
        requestKey: `r${i}`,
        attemptNumber: 1,
        outcome: 'FAILURE',
        onEdgePath: true,
      })),
      evidenceServiceIds: ['payments-api'],
    });
    const sev = determineSeverity({
      blastRadius: highVolume,
      burnEvaluation: { anyFired: false },
      attribution: {
        status: 'PROPOSED',
        causeType: 'POD',
        causalServiceId: 'payments-api',
      },
    });
    expect(sev.severity).not.toBe('SEV-1');
  });
});

describe('AssessBlastRadius / DetermineSeverity use cases', () => {
  async function seed() {
    const clock = createSystemClockAdapter();
    const incidents = createInMemoryIncidentRepository();
    const telemetry = createInMemoryTelemetryRepository();
    const blastRadius = createInMemoryBlastRadiusRepository();
    const attributions = createInMemoryAttributionRepository();
    const audit = createInMemoryAuditStore({ clock });

    const incident = await incidents.save({
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      runId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      serviceId: 'payments-api',
      summary: 'retry storm',
      fingerprint: 'fp-r3',
      category: 'INTERNAL_SYSTEM_ERROR',
      severity: 'UNATTRIBUTED',
      severityReason: 'Pending impact evaluation',
      status: 'ATTRIBUTED',
      decisionStatus: 'PENDING',
      recurrenceOf: null,
      detectedAt: '2026-05-01T10:00:00.000Z',
      updatedAt: '2026-05-01T10:00:00.000Z',
      statusEnteredAt: '2026-05-01T10:00:00.000Z',
      version: 1,
    });

    await attributions.save({
      id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      runId: incident.runId,
      incidentId: incident.id,
      analysisId: null,
      revisionId: null,
      causeType: 'DEPENDENCY',
      status: 'PROPOSED',
      causalServiceId: 'ledger-service',
      causalComponent: 'ledger-core',
      explanation: 'upstream failure',
      ruledOut: [],
      missingEvidence: [],
      reviewerId: null,
      reviewedAt: null,
      reviewNote: null,
    });

    return { clock, incidents, telemetry, blastRadius, attributions, audit, incident };
  }

  it('persists assessment, basis and emits severity-changed event', async () => {
    const ctx = await seed();
    const observations = [
      {
        serviceId: 'payments-api',
        route: '/v1/pay',
        journey: 'checkout',
        requestKey: 'req-1',
        attemptNumber: 1,
        outcome: 'FAILURE',
        onEdgePath: true,
        callerServiceId: 'payments-api',
        calleeServiceId: 'ledger-service',
      },
      {
        serviceId: 'payments-api',
        route: '/v1/pay',
        journey: 'checkout',
        requestKey: 'req-1',
        attemptNumber: 2,
        outcome: 'FAILURE',
        onEdgePath: true,
      },
      {
        serviceId: 'ledger-service',
        route: '/internal/post',
        requestKey: 'req-1',
        attemptNumber: 1,
        outcome: 'FAILURE',
        onEdgePath: false,
      },
    ];

    const determine = createDetermineSeverity({
      incidents: ctx.incidents,
      telemetry: ctx.telemetry,
      attributions: ctx.attributions,
      blastRadius: ctx.blastRadius,
      audit: ctx.audit,
      clock: ctx.clock,
    });

    const result = await determine({
      incidentId: ctx.incident.id,
      observations,
      burnEvaluation: { anyFired: true, tiers: [{ tier: 1, decision: 'FIRED' }] },
    });

    expect(result.severity).toBe('SEV-1');
    expect(result.assessment).toBeTruthy();
    expect(result.assessment.calculationBasis).toBeTruthy();
    expect(result.blastRadius.amplification.loadAmplification).toBeGreaterThan(1);
    expect(result.severityChangedEvent?.type).toBe('incident.severity_changed');

    const updated = await ctx.incidents.findById(ctx.incident.id);
    expect(updated?.severity).toBe('SEV-1');

    const auditEvents = await ctx.audit.listByIncident(ctx.incident.id);
    expect(
      auditEvents.some((e) => e.eventType === 'incident.severity_changed'),
    ).toBe(true);
    expect(auditEvents.some((e) => e.eventType === 'blast_radius.assessed')).toBe(
      true,
    );
  });

  it('AssessBlastRadius alone persists calculation metrics', async () => {
    const ctx = await seed();
    const assess = createAssessBlastRadius({
      incidents: ctx.incidents,
      telemetry: ctx.telemetry,
      attributions: ctx.attributions,
      blastRadius: ctx.blastRadius,
      audit: ctx.audit,
      clock: ctx.clock,
    });

    const { assessment, result } = await assess({
      incidentId: ctx.incident.id,
      observations: [
        {
          serviceId: 'payments-api',
          requestKey: 'x',
          attemptNumber: 1,
          outcome: 'FAILURE',
          onEdgePath: true,
        },
        {
          serviceId: 'payments-api',
          requestKey: 'x',
          attemptNumber: 2,
          outcome: 'SUCCESS',
          onEdgePath: true,
        },
      ],
    });

    expect(assessment.totalAttempts).toBe(2);
    expect(assessment.retryAttempts).toBe(1);
    expect(assessment.loadAmplification).toBeCloseTo(2, 6);
    expect(result.amplification.attemptsPerFailedRequest).toBeCloseTo(2, 6);
  });
});
