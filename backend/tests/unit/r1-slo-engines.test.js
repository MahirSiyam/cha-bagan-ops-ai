import { describe, expect, it } from 'vitest';
import { evaluateExclusions } from '../../src/domain/engines/exclusion.engine.js';
import { evaluateSli } from '../../src/domain/engines/sli.engine.js';
import { evaluateBurnRate } from '../../src/domain/engines/burn-rate.engine.js';
import { calculateErrorBudget } from '../../src/domain/engines/error-budget.engine.js';
import { detectAnomaly } from '../../src/domain/engines/anomaly.engine.js';
import {
  DEFAULT_EXCLUSION_RULES,
  DEFAULT_OBJECTIVE,
  EDGE_SERVICE_IDS,
  isEdgeService,
} from '../../src/domain/value-objects/service-topology.js';
import { createUpdateSloConfiguration } from '../../src/application/use-cases/update-slo-configuration.js';
import { createInMemorySloConfigRepository } from '../../src/infrastructure/database/in-memory-slo-config-repository.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';
import { ForbiddenError } from '../../src/domain/errors/http-domain-error.js';

const RULES = [...DEFAULT_EXCLUSION_RULES];

/**
 * @param {Partial<import('../../src/domain/policies/exclusion-specifications.js').ObservationLike> & { observationKey: string }} partial
 */
function obs(partial) {
  return {
    requestKey: null,
    attemptNumber: 1,
    isCanary: false,
    meshRejected: false,
    onEdgePath: true,
    outcome: 'SUCCESS',
    serviceId: 'payments-api',
    route: '/pay',
    ...partial,
  };
}

describe('R1 service topology', () => {
  it('models eight official services and edge-path visibility', () => {
    expect(EDGE_SERVICE_IDS).toEqual([
      'gateway-edge',
      'payments-api',
      'ledger-service',
      'kyc-service',
      'fx-rates-service',
    ]);
    expect(isEdgeService('settlement-service')).toBe(false);
    expect(isEdgeService('fx-rates-cache')).toBe(false);
    expect(isEdgeService('notification-service')).toBe(false);
  });
});

describe('R1 exclusion engine', () => {
  it('excludes active canary traffic and reports canary health separately', () => {
    const result = evaluateExclusions({
      exclusionRules: RULES,
      observations: [
        obs({ observationKey: 'c1', isCanary: true, outcome: 'SUCCESS' }),
        obs({ observationKey: 'c2', isCanary: true, outcome: 'ERROR' }),
        obs({ observationKey: 'n1', outcome: 'SUCCESS' }),
      ],
    });
    expect(result.ruleCounts.ACTIVE_CANARY).toBe(2);
    expect(result.eligibleCount).toBe(1);
    expect(result.canaryHealth.total).toBe(2);
    expect(result.canaryHealth.successRate).toBe(0.5);
  });

  it('excludes mesh local rate-limiter rejections and reports shed rate', () => {
    const result = evaluateExclusions({
      exclusionRules: RULES,
      observations: [
        obs({ observationKey: 'm1', meshRejected: true, outcome: 'REJECTED' }),
        obs({ observationKey: 'm2', outcome: 'SUCCESS' }),
      ],
    });
    expect(result.ruleCounts.MESH_LOCAL_REJECTION).toBe(1);
    expect(result.meshShed.shedRate).toBe(0.5);
    expect(result.eligibleCount).toBe(1);
  });

  it('deduplicates retry attempts for the same request identity', () => {
    const result = evaluateExclusions({
      exclusionRules: RULES,
      observations: [
        obs({
          observationKey: 'r1a1',
          requestKey: 'req-1',
          attemptNumber: 1,
          outcome: 'ERROR',
        }),
        obs({
          observationKey: 'r1a2',
          requestKey: 'req-1',
          attemptNumber: 2,
          outcome: 'SUCCESS',
        }),
      ],
    });
    expect(result.ruleCounts.DUPLICATE_RETRY).toBe(1);
    expect(result.eligibleCount).toBe(1);
    expect(result.eligible[0].attemptNumber).toBe(1);
  });

  it('excludes off-edge traffic', () => {
    const result = evaluateExclusions({
      exclusionRules: RULES,
      observations: [
        obs({ observationKey: 'o1', onEdgePath: false, serviceId: 'settlement-service' }),
        obs({ observationKey: 'o2', onEdgePath: true }),
      ],
    });
    expect(result.ruleCounts.OFF_EDGE_PATH).toBe(1);
    expect(result.eligibleCount).toBe(1);
  });

  it('reports overlapping exclusions and counterfactuals without each rule', () => {
    const result = evaluateExclusions({
      exclusionRules: RULES,
      observations: [
        obs({
          observationKey: 'x1',
          isCanary: true,
          meshRejected: true,
          outcome: 'REJECTED',
        }),
        obs({ observationKey: 'ok', outcome: 'SUCCESS' }),
      ],
    });
    expect(result.overlappingExclusions).toBe(1);
    expect(result.counterfactuals.ACTIVE_CANARY.eligibleCount).toBeGreaterThanOrEqual(1);
  });
});

describe('R1 SLI engine', () => {
  it('computes successful eligible / total eligible', () => {
    const result = evaluateSli({
      serviceId: 'payments-api',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T00:05:00.000Z',
      objective: DEFAULT_OBJECTIVE,
      exclusionRules: RULES,
      observations: [
        obs({ observationKey: '1', outcome: 'SUCCESS' }),
        obs({ observationKey: '2', outcome: 'ERROR' }),
        obs({ observationKey: '3', isCanary: true, outcome: 'ERROR' }),
      ],
    });
    expect(result.eligibleCount).toBe(2);
    expect(result.successCount).toBe(1);
    expect(result.sli).toBe(0.5);
    expect(result.burnRate).toBeCloseTo(0.5 / (1 - DEFAULT_OBJECTIVE), 8);
  });

  it('returns null SLI for zero eligible requests', () => {
    const result = evaluateSli({
      serviceId: 'payments-api',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T00:05:00.000Z',
      objective: DEFAULT_OBJECTIVE,
      exclusionRules: RULES,
      observations: [
        obs({ observationKey: 'c', isCanary: true, outcome: 'ERROR' }),
      ],
    });
    expect(result.eligibleCount).toBe(0);
    expect(result.sli).toBeNull();
    expect(result.burnRate).toBeNull();
  });

  it('does not compute user-visible SLI for off-edge services', () => {
    const result = evaluateSli({
      serviceId: 'settlement-service',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T00:05:00.000Z',
      objective: DEFAULT_OBJECTIVE,
      exclusionRules: RULES,
      observations: [obs({ observationKey: '1', serviceId: 'settlement-service' })],
    });
    expect(result.userVisibleSli).toBe(false);
    expect(result.sli).toBeNull();
  });

  it('keeps request and metric paths consistent without averaging', () => {
    const requestPath = evaluateSli({
      serviceId: 'payments-api',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T00:05:00.000Z',
      objective: 0.999,
      exclusionRules: [],
      source: 'REQUESTS',
      observations: [
        obs({ observationKey: '1', outcome: 'SUCCESS' }),
        obs({ observationKey: '2', outcome: 'ERROR' }),
      ],
    });
    const metricPath = evaluateSli({
      serviceId: 'payments-api',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T00:05:00.000Z',
      objective: 0.999,
      exclusionRules: [],
      source: 'METRICS',
      metricCounts: {
        observedCount: 2,
        successCount: 1,
        failureCount: 1,
      },
    });
    expect(requestPath.sli).toBe(metricPath.sli);
    expect(requestPath.burnRate).toBeCloseTo(/** @type {number} */ (metricPath.burnRate), 10);
    expect(requestPath.source).toBe('REQUESTS');
    expect(metricPath.source).toBe('METRICS');
  });
});

describe('R1 burn-rate engine', () => {
  const evaluatedAt = '2026-01-01T01:00:00.000Z';

  function denseErrors(spanSeconds, count) {
    /** @type {ReturnType<typeof obs>[]} */
    const rows = [];
    for (let i = 0; i < count; i += 1) {
      const offset = Math.floor((spanSeconds * i) / Math.max(count - 1, 1));
      const ts = new Date(Date.parse(evaluatedAt) - (spanSeconds - offset) * 1000).toISOString();
      rows.push(
        obs({
          observationKey: `e-${i}`,
          outcome: 'ERROR',
          observedAt: ts,
        }),
      );
    }
    return rows;
  }

  it('reports insufficient coverage for longer windows when only five minutes exist', () => {
    const observations = denseErrors(300, 20);
    const result = evaluateBurnRate({
      serviceId: 'payments-api',
      evaluatedAt,
      objective: DEFAULT_OBJECTIVE,
      exclusionRules: [],
      observations,
      telemetrySpanSeconds: 300,
    });
    expect(result.tiers.find((t) => t.tier === 1)?.decision).toBe('INSUFFICIENT_DATA');
    expect(result.tiers.find((t) => t.tier === 4)?.decision).toBe('INSUFFICIENT_DATA');
  });

  it('evaluates all four burn tiers under documented simulation assumption', () => {
    const observations = denseErrors(300, 50);
    const result = evaluateBurnRate({
      serviceId: 'payments-api',
      evaluatedAt,
      objective: DEFAULT_OBJECTIVE,
      exclusionRules: [],
      observations,
      telemetrySpanSeconds: 300,
      assumptions: { simulateMissingHistory: true },
    });
    expect(result.tiers).toHaveLength(4);
    for (const tier of result.tiers) {
      expect(['FIRED', 'NOT_FIRED']).toContain(tier.decision);
      expect(tier.longWindow?.coverage).toBe('SIMULATED');
      expect(tier.shortWindow?.coverage).toBe('SIMULATED');
    }
    expect(result.anyFired).toBe(true);
  });

  it('requires both windows to meet the threshold to fire', () => {
    const observations = [
      obs({
        observationKey: 'ok1',
        outcome: 'SUCCESS',
        observedAt: '2026-01-01T00:59:50.000Z',
      }),
      obs({
        observationKey: 'ok2',
        outcome: 'SUCCESS',
        observedAt: '2026-01-01T00:30:00.000Z',
      }),
    ];
    const result = evaluateBurnRate({
      serviceId: 'payments-api',
      evaluatedAt,
      objective: DEFAULT_OBJECTIVE,
      exclusionRules: [],
      observations,
      telemetrySpanSeconds: 3600,
      assumptions: { simulateMissingHistory: true },
    });
    const tier1 = result.tiers.find((t) => t.tier === 1);
    expect(tier1?.decision).toBe('NOT_FIRED');
  });
});

describe('R1 error-budget engine', () => {
  it('never fabricates 30-day history without a documented assumption', () => {
    const result = calculateErrorBudget({
      serviceId: 'payments-api',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-01T00:05:00.000Z',
      objective: DEFAULT_OBJECTIVE,
      windowDays: 30,
      exclusionRules: [],
      observations: [
        obs({ observationKey: '1', outcome: 'ERROR' }),
        obs({ observationKey: '2', outcome: 'SUCCESS' }),
      ],
      telemetrySpanSeconds: 300,
    });
    expect(result.basis).toBe('INSUFFICIENT_DATA');
    expect(result.allowedFailures).toBeNull();
  });

  it('computes measured budget arithmetic when coverage is sufficient', () => {
    const result = calculateErrorBudget({
      serviceId: 'payments-api',
      windowStart: '2026-01-01T00:00:00.000Z',
      windowEnd: '2026-01-31T00:00:00.000Z',
      objective: 0.999,
      windowDays: 30,
      exclusionRules: [],
      observations: [
        obs({ observationKey: '1', outcome: 'SUCCESS' }),
        obs({ observationKey: '2', outcome: 'SUCCESS' }),
        obs({ observationKey: '3', outcome: 'ERROR' }),
      ],
      telemetrySpanSeconds: 30 * 24 * 3600,
    });
    expect(result.basis).toBe('MEASURED');
    expect(result.eligibleRequests).toBe(3);
    expect(result.allowedFailures).toBeCloseTo(3 * 0.001, 10);
    expect(result.consumedFailures).toBe(1);
    expect(result.remainingFailures).toBeCloseTo(3 * 0.001 - 1, 10);
  });
});

describe('R1 anomaly + SLO configuration', () => {
  it('detects anomalies from burn / SLI signals without an LLM', () => {
    const evaluatedAt = '2026-01-01T01:00:00.000Z';
    const observations = Array.from({ length: 40 }, (_, i) =>
      obs({
        observationKey: `a-${i}`,
        outcome: 'ERROR',
        observedAt: new Date(Date.parse(evaluatedAt) - i * 1000).toISOString(),
      }),
    );
    const result = detectAnomaly({
      serviceId: 'payments-api',
      evaluatedAt,
      windowStart: '2026-01-01T00:55:00.000Z',
      windowEnd: evaluatedAt,
      objective: DEFAULT_OBJECTIVE,
      exclusionRules: [],
      observations,
      telemetrySpanSeconds: 300,
      assumptions: { simulateMissingHistory: true },
    });
    expect(result.anomalyDetected).toBe(true);
    expect(result.signals.some((s) => s.code.startsWith('BURN_TIER_'))).toBe(true);
  });

  it('supports versioned objective changes without re-ingestion', async () => {
    const sloConfigs = createInMemorySloConfigRepository();
    const update = createUpdateSloConfiguration({
      sloConfigs,
      clock: createSystemClockAdapter(),
    });

    const first = await update({
      operatorRole: 'SRE',
      operatorId: '11111111-1111-1111-1111-111111111111',
      serviceId: 'payments-api',
      objective: 0.999,
    });
    expect(first.config.version).toBe(1);
    expect(first.config.active).toBe(true);

    const second = await update({
      operatorRole: 'SERVICE_OWNER',
      serviceId: 'payments-api',
      objective: 0.995,
      exclusionRules: ['ACTIVE_CANARY', 'OFF_EDGE_PATH'],
    });
    expect(second.config.version).toBe(2);
    expect(second.config.objective).toBe(0.995);
    expect(second.previousActive?.active).toBe(false);

    const active = await sloConfigs.list({ serviceId: 'payments-api', activeOnly: true });
    expect(active).toHaveLength(1);
    expect(active[0].version).toBe(2);

    await expect(
      update({
        operatorRole: 'PLATFORM_ENGINEER',
        serviceId: 'payments-api',
        objective: 0.99,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
