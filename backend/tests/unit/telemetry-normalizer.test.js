import { describe, expect, it } from 'vitest';
import {
  expandCompactRows,
  normalizeRequestObservation,
} from '../../src/domain/engines/telemetry-normalizer.js';
import { formatBst, fromWindowOffset } from '../../src/domain/value-objects/time.js';
import { DomainError } from '../../src/domain/errors/domain-error.js';

describe('telemetry ACL normalizer', () => {
  it('normalizes request observations and rejects unknown services', () => {
    const known = new Set(['payments-api']);
    const normalized = normalizeRequestObservation(
      {
        observation_key: 'obs-1',
        service_id: 'payments-api',
        route: '/pay',
        outcome: 'ERROR',
        status_code: 500,
        attempt_number: 1,
        observed_at: '2026-01-01T00:00:00.000Z',
        is_canary: false,
        mesh_rejected: false,
        on_edge_path: true,
        latency_ms: 42,
        trace_id: 'abc',
      },
      { knownServiceIds: known },
    );
    expect(normalized.serviceId).toBe('payments-api');
    expect(normalized.observedAt).toBe('2026-01-01T00:00:00.000Z');

    expect(() =>
      normalizeRequestObservation(
        {
          observation_key: 'obs-2',
          service_id: 'no-such-service',
          route: '/x',
          outcome: 'SUCCESS',
          attempt_number: 1,
          observed_at: '2026-01-01T00:00:00.000Z',
        },
        { knownServiceIds: known },
      ),
    ).toThrow(DomainError);
  });

  it('rejects malformed records', () => {
    expect(() =>
      normalizeRequestObservation({
        observation_key: 'obs',
        service_id: 'payments-api',
        route: '/pay',
        outcome: 'NOPE',
        attempt_number: 1,
        observed_at: '2026-01-01T00:00:00.000Z',
      }),
    ).toThrow(/invalid outcome/);
  });

  it('expands compact columns/rows with window-relative offsets', () => {
    const rows = expandCompactRows({
      windowStart: '2026-01-01T00:00:00.000Z',
      columns: ['offset_ms', 'service_id', 'route', 'outcome', 'observation_key', 'attempt_number'],
      rows: [[1500, 'payments-api', '/pay', 'SUCCESS', 'obs-1', 1]],
    });
    expect(rows[0].observed_at).toBe(fromWindowOffset('2026-01-01T00:00:00.000Z', 1500));
    expect(formatBst(rows[0].observed_at)).toContain('+06:00');
  });
});
