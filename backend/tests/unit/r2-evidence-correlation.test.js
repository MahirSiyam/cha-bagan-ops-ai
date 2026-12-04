import { describe, expect, it } from 'vitest';
import { correlateEvidence } from '../../src/domain/engines/evidence-correlation.engine.js';
import { DomainError } from '../../src/domain/errors/domain-error.js';

const windowStart = '2026-05-01T10:00:00.000Z';
const windowEnd = '2026-05-01T10:15:00.000Z';

describe('evidence correlation engine', () => {
  it('rejects unknown services', () => {
    expect(() =>
      correlateEvidence({
        serviceId: 'not-a-real-service',
        windowStart,
        windowEnd,
        evidence: [],
      }),
    ).toThrow(DomainError);
  });

  it('refuses fx-rates-service / fx-rates-cache confusion', () => {
    const bundle = correlateEvidence({
      serviceId: 'fx-rates-service',
      windowStart,
      windowEnd,
      evidence: [
        {
          id: 'ev-cache',
          kind: 'METRIC',
          serviceId: 'fx-rates-cache',
          observedAt: '2026-05-01T10:05:00.000Z',
          payload: { value: 1 },
        },
      ],
    });
    expect(bundle.rejectedEvidenceIds).toContain('ev-cache');
    expect(bundle.matchedEvidenceIds).not.toContain('ev-cache');
  });

  it('correlates by service, time window and trace identity', () => {
    const bundle = correlateEvidence({
      serviceId: 'payments-api',
      windowStart,
      windowEnd,
      traceId: 'trace-1',
      evidence: [
        {
          id: 'm1',
          kind: 'METRIC',
          serviceId: 'payments-api',
          observedAt: '2026-05-01T10:05:00.000Z',
          payload: {},
        },
        {
          id: 't-wrong',
          kind: 'TRACE',
          serviceId: 'payments-api',
          observedAt: '2026-05-01T10:05:00.000Z',
          traceId: 'trace-other',
          payload: {},
        },
        {
          id: 't1',
          kind: 'TRACE',
          serviceId: 'payments-api',
          observedAt: '2026-05-01T10:05:00.000Z',
          traceId: 'trace-1',
          payload: {},
        },
      ],
    });
    expect(bundle.matchedEvidenceIds).toEqual(['m1', 't1']);
    expect(bundle.metrics).toHaveLength(1);
    expect(bundle.traces).toHaveLength(1);
  });
});
