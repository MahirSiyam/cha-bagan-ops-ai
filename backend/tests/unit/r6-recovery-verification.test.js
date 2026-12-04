import { describe, expect, it } from 'vitest';
import { verifyRecovery } from '../../src/domain/engines/recovery-verification.engine.js';

const window = {
  windowStart: '2026-05-01T10:00:00.000Z',
  windowEnd: '2026-05-01T10:15:00.000Z',
};

describe('R6 recovery verification engine', () => {
  it('never declares recovery when telemetry is unavailable', () => {
    const result = verifyRecovery({
      serviceId: 'payments-api',
      executionSucceeded: true,
      telemetryAvailable: false,
      observations: [],
      objective: 0.999,
      ...window,
    });
    expect(result.result).toBe('INSUFFICIENT_DATA');
    expect(result.recoveryVerified).toBe(false);
    expect(result.actionExecutionSuccess).toBe(true);
    expect(result.symptomResolved).toBe(false);
  });

  it('never declares recovery when telemetry is stale', () => {
    const result = verifyRecovery({
      serviceId: 'payments-api',
      executionSucceeded: true,
      telemetryAvailable: true,
      telemetryStale: true,
      observations: [{ serviceId: 'payments-api', outcome: 'SUCCESS', onEdgePath: true }],
      objective: 0.999,
      ...window,
    });
    expect(result.result).toBe('INSUFFICIENT_DATA');
    expect(result.recoveryVerified).toBe(false);
  });

  it('records action success separately from recovery verified', () => {
    const result = verifyRecovery({
      serviceId: 'payments-api',
      executionSucceeded: false,
      telemetryAvailable: true,
      observations: Array.from({ length: 10 }, (_, i) => ({
        id: String(i),
        serviceId: 'payments-api',
        outcome: 'SUCCESS',
        onEdgePath: true,
      })),
      objective: 0.999,
      ...window,
    });
    expect(result.actionExecutionSuccess).toBe(false);
    expect(result.recoveryVerified).toBe(false);
    expect(result.result).toBe('FAILED');
  });

  it('verifies POD indicator for isolated-pod incidents without inventing edge SLI', () => {
    const result = verifyRecovery({
      serviceId: 'payments-api',
      causeType: 'POD',
      affectedPods: ['bad-pod'],
      executionSucceeded: true,
      telemetryAvailable: true,
      observations: [
        {
          serviceId: 'payments-api',
          outcome: 'SUCCESS',
          pod: 'bad-pod',
          onEdgePath: true,
        },
        {
          serviceId: 'payments-api',
          outcome: 'SUCCESS',
          pod: 'bad-pod',
          onEdgePath: true,
        },
      ],
      objective: 0.999,
      recoveryTarget: { maxErrorRate: 0, minSli: 1 },
      simulatedConfigSnapshot: { quarantined: false },
      ...window,
    });
    expect(result.indicator).toBe('POD');
    expect(result.evaluation.inventedEdgeSli).toBe(false);
    expect(result.result).toBe('PASSED');
    expect(result.causeRemoved).toBe(true);
    expect(result.symptomResolved).toBe(true);
    expect(result.recoveryVerified).toBe(true);
  });

  it('verifies CANARY indicator rather than edge SLI', () => {
    const result = verifyRecovery({
      serviceId: 'ledger-service',
      causeType: 'CANARY',
      executionSucceeded: true,
      telemetryAvailable: true,
      observations: [
        {
          serviceId: 'ledger-service',
          outcome: 'SUCCESS',
          isCanary: true,
        },
        {
          serviceId: 'ledger-service',
          outcome: 'FAILURE',
          isCanary: false,
        },
      ],
      objective: 0.999,
      recoveryTarget: { maxErrorRate: 0, minSli: 1 },
      simulatedConfigSnapshot: { quarantined: false },
      ...window,
    });
    expect(result.indicator).toBe('CANARY');
    expect(result.result).toBe('PASSED');
  });

  it('verifies INTERNAL_DEPENDENCY for upstream causal service', () => {
    const result = verifyRecovery({
      serviceId: 'payments-api',
      causalServiceId: 'fx-rates-service',
      causeType: 'DEPENDENCY',
      executionSucceeded: true,
      telemetryAvailable: true,
      observations: [
        {
          serviceId: 'fx-rates-service',
          outcome: 'SUCCESS',
          onEdgePath: false,
        },
      ],
      objective: 0.999,
      recoveryTarget: { maxErrorRate: 0 },
      simulatedConfigSnapshot: { revision: 'r2', applied: true },
      ...window,
    });
    expect(result.indicator).toBe('INTERNAL_DEPENDENCY');
    expect(result.result).toBe('PASSED');
  });

  it('fails when symptom remains unresolved', () => {
    const result = verifyRecovery({
      serviceId: 'payments-api',
      executionSucceeded: true,
      telemetryAvailable: true,
      observations: Array.from({ length: 10 }, (_, i) => ({
        id: String(i),
        serviceId: 'payments-api',
        outcome: i < 5 ? 'FAILURE' : 'SUCCESS',
        onEdgePath: true,
      })),
      objective: 0.999,
      ...window,
    });
    expect(result.result).toBe('FAILED');
    expect(result.symptomResolved).toBe(false);
    expect(result.recoveryVerified).toBe(false);
  });
});
