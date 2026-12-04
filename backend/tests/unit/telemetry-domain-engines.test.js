import { describe, expect, it } from 'vitest';
import { evaluateAggregate } from '../../src/domain/engines/aggregate-telemetry.engine.js';
import { logEntryToObservation } from '../../src/domain/engines/log-request-normalizer.js';
import { redactText, pickSafeFields } from '../../src/domain/engines/telemetry-redaction.js';
import { classifyHttpStatus } from '../../src/domain/engines/http-status-classification.js';
import { bucketKeyFor, planPollWindow, supportedBurnWindows } from '../../src/domain/engines/poll-window.js';
import { evaluateSli } from '../../src/domain/engines/sli.engine.js';
import { evaluateBurnRate } from '../../src/domain/engines/burn-rate.engine.js';
import { detectAnomaly } from '../../src/domain/engines/anomaly.engine.js';

const NOW = Date.parse('2026-12-05T10:00:00.000Z');
const RULES = ['ACTIVE_CANARY', 'MESH_LOCAL_REJECTION', 'DUPLICATE_RETRY', 'OFF_EDGE_PATH'];
const series = (over) => ({
  status: 200, route: '/pay', pod: null, version: null, canary: false,
  meshRejected: false, onEdgePath: true, attempt: 1, requests: 10, ...over,
});
const aggregate = (s, over = {}) => ({
  service: 'payments-api', from: 'x', to: 'y', windowSeconds: 60, series: s,
  lastSampleAt: new Date(NOW - 1000).toISOString(), ...over,
});
const evaluate = (s, over) => evaluateAggregate(aggregate(s, over), { exclusionRules: RULES, nowMs: NOW, staleMs: 60_000 });

describe('aggregate evaluation', () => {
  it('counts eligible failures and successes; never creates request observations', () => {
    const r = evaluate([series({ status: 500, requests: 5 }), series({ status: 200, requests: 95 })]);
    expect(r.status).toBe('OK');
    expect(r.metricCounts).toMatchObject({ observedCount: 100, successCount: 95, failureCount: 5 });
    expect(r).not.toHaveProperty('observations');
  });

  it('excludes canary failures and mesh rejections by the existing rules', () => {
    const r = evaluate([
      series({ status: 500, requests: 20, canary: true }),
      series({ status: 429, requests: 20, meshRejected: true }),
      series({ status: 200, requests: 60 }),
    ]);
    expect(r.metricCounts.failureCount).toBe(0);
    expect(r.metricCounts.successCount).toBe(60);
    expect(r.metricCounts.preExcludedByRule).toBeDefined();
  });

  it('treats ordinary 4xx as good events (client error) and 5xx/408/429 as failures', () => {
    expect(classifyHttpStatus(404).serverFailure).toBe(false);
    expect(classifyHttpStatus(404).outcome).toBe('SUCCESS');
    for (const code of [500, 503, 408, 429]) expect(classifyHttpStatus(code).serverFailure).toBe(true);
    expect(classifyHttpStatus(undefined).outcome).toBe('UNKNOWN');
  });

  it('reports NO_DATA, ZERO_TRAFFIC and STALE explicitly', () => {
    expect(evaluate([]).status).toBe('NO_DATA');
    expect(evaluate([series({ requests: 0 })]).status).toBe('ZERO_TRAFFIC');
    expect(evaluate([series({ status: 500 })], { lastSampleAt: new Date(NOW - 10 * 60_000).toISOString() }).status).toBe('STALE');
  });

  it('a missing classification label makes the aggregate INSUFFICIENT_CLASSIFICATION (never assumed safe)', () => {
    const r = evaluate([series({ status: 500, canary: null })]);
    expect(r.status).toBe('INSUFFICIENT_CLASSIFICATION');
    expect(r.metricCounts).toBeNull();
  });

  it('a missing label for a rule that is not configured does not block evaluation', () => {
    const r = evaluateAggregate(
      aggregate([series({ status: 500, canary: null, requests: 4 }), series({ requests: 96, canary: null })]),
      { exclusionRules: ['MESH_LOCAL_REJECTION'], nowMs: NOW, staleMs: 60_000 },
    );
    expect(r.status).toBe('OK');
  });

  it('summarises per-pod failures for correlation without inventing requests', () => {
    const r = evaluate([
      series({ status: 500, pod: 'p1', requests: 9 }),
      series({ status: 200, pod: 'p2', requests: 50 }),
    ]);
    expect(r.pods.find((p) => p.pod === 'p1')).toMatchObject({ requests: 9, serverFailures: 9 });
  });
});

describe('log -> observation normalization (no fabrication)', () => {
  const ctx = { runId: 'run-1', serviceId: 'payments-api' };
  const entry = (fields, extra = {}) => ({
    timestamp: '2026-12-05T09:59:50.000Z', tsNs: '1780653590000000000', message: '', streamLabels: {},
    fields: { service: 'payments-api', route: '/pay', status_code: 500, canary: false, mesh_rejected: false, traffic_source: 'edge', ...fields },
    ...extra,
  });

  it('converts a complete structured log into an observation row', () => {
    const r = logEntryToObservation(entry({ request_id: 'req-9' }), ctx);
    expect(r.ok).toBe(true);
    expect(r.row.status_code ?? r.row.statusCode).toBe(500);
    expect(JSON.stringify(r.row)).toContain('req-9');
  });

  it.each(['canary', 'mesh_rejected', 'traffic_source', 'route', 'status_code'])(
    'rejects a log missing %s instead of defaulting it',
    (missing) => {
      const fields = { service: 'payments-api', route: '/pay', status_code: 500, canary: false, mesh_rejected: false, traffic_source: 'edge' };
      delete fields[missing];
      const r = logEntryToObservation({ timestamp: '2026-12-05T09:59:50.000Z', tsNs: '1', fields, streamLabels: {} }, ctx);
      expect(r.ok).toBe(false);
      expect(r.reason).toBe('MISSING_FIELDS');
    },
  );

  it('never invents a request id: without one the key is derived from the log line itself', () => {
    const a = logEntryToObservation(entry({}), ctx);
    const b = logEntryToObservation(entry({}), ctx);
    expect(a.ok).toBe(true);
    expect(a.row.observation_key ?? a.row.observationKey).toBe(b.row.observation_key ?? b.row.observationKey);
    expect(JSON.stringify(a.row)).not.toMatch(/"request_key":"req-/);
  });

  it('isolates runs and services', () => {
    expect(logEntryToObservation(entry({ run_id: 'other' }), ctx).reason).toBe('FOREIGN_RUN');
    expect(logEntryToObservation(entry({ service: 'ledger-service' }), ctx).reason).toBe('SERVICE_MISMATCH');
  });
});

describe('redaction', () => {
  it('removes bearer tokens, API keys, JWTs, key=value secrets and long digit runs', () => {
    const out = redactText(
      'Authorization: Bearer abc123 token=xyz password=hunter2 key gsk_abcdefghijklmnopqrstuvwxyz1234 sk-abcdefghijklmnopqrstuvwxyz1234 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig card 4111 1111 1111 1111 4111111111111111',
    );
    for (const secret of ['abc123', 'hunter2', 'gsk_abcdefghijklmnopqrstuvwxyz1234', 'sk-abcdefghijklmnopqrstuvwxyz1234', 'eyJhbGciOiJIUzI1NiJ9', '4111111111111111']) {
      expect(out).not.toContain(secret);
    }
  });

  it('keeps only allow-listed fields', () => {
    const safe = pickSafeFields({ route: '/pay', authorization: 'x', cookie: 'y', status_code: 500 }, ['route', 'status_code'], ['route']);
    expect(Object.keys(safe).sort()).toEqual(['route', 'status_code']);
  });
});

describe('poll window planning', () => {
  it('first poll covers one query window; later polls resume at watermark minus overlap', () => {
    const first = planPollWindow({ nowMs: NOW, watermarkMs: null, queryWindowMs: 60_000, overlapMs: 5_000, maxCatchUpMs: 3_600_000 });
    expect(Date.parse(first.from)).toBe(NOW - 60_000);
    expect(Date.parse(first.to)).toBe(NOW);
    const next = planPollWindow({ nowMs: NOW + 15_000, watermarkMs: NOW, queryWindowMs: 60_000, overlapMs: 5_000, maxCatchUpMs: 3_600_000 });
    expect(Date.parse(next.from)).toBe(NOW - 5_000);
    expect(next.gapMs).toBe(0);
  });

  it('catches up after downtime but bounds the range and reports the unread gap', () => {
    const p = planPollWindow({ nowMs: NOW + 3 * 3_600_000, watermarkMs: NOW, queryWindowMs: 60_000, overlapMs: 5_000, maxCatchUpMs: 3_600_000 });
    expect(Date.parse(p.to) - Date.parse(p.from)).toBeLessThanOrEqual(3_600_000);
    expect(p.gapMs).toBeGreaterThan(0);
  });

  it('bucket keys are stable inside a bucket and change across buckets', () => {
    expect(bucketKeyFor(NOW + 5_000, 60_000)).toBe(bucketKeyFor(NOW + 50_000, 60_000));
    expect(bucketKeyFor(NOW, 60_000)).not.toBe(bucketKeyFor(NOW + 60_000, 60_000));
  });

  it('only evaluates burn windows that the observed coverage supports', () => {
    const tiers = [{ tier: 1, longSeconds: 3600, shortSeconds: 300, threshold: 14.4 }];
    expect(supportedBurnWindows(tiers, 100)).toEqual([]);
    expect(supportedBurnWindows(tiers, 400)).toEqual([]); // a tier needs BOTH windows covered
    expect(supportedBurnWindows(tiers, 4000).sort((a, b) => a - b)).toEqual([300, 3600]);
  });
});

describe('detection gating (incidentWorthy)', () => {
  const base = {
    runId: 'run-1', serviceId: 'payments-api', sloConfigId: null,
    objective: 0.999, windowDays: 30, exclusionRules: RULES,
    tiers: [{ tier: 1, longSeconds: 3600, shortSeconds: 300, threshold: 14.4 }],
    telemetrySpanSeconds: 120,
    windowStart: '2026-12-05T09:59:00.000Z', windowEnd: '2026-12-05T10:00:00.000Z',
    evaluatedAt: '2026-12-05T10:00:00.000Z',
  };

  it('eligible failures are incident-worthy', () => {
    const r = detectAnomaly({ ...base, source: 'METRICS', metricCounts: { observedCount: 100, successCount: 90, failureCount: 10, preExcludedByRule: {} } });
    expect(r.incidentWorthy).toBe(true);
  });

  it('all traffic excluded is NOT incident-worthy even though the SLI engine flags an anomaly', () => {
    const r = detectAnomaly({ ...base, source: 'METRICS', metricCounts: { observedCount: 10, successCount: 0, failureCount: 0, preExcludedByRule: { ACTIVE_CANARY: 10 } } });
    expect(r.incidentWorthy).toBe(false);
  });

  it('a healthy window is not incident-worthy', () => {
    const r = detectAnomaly({ ...base, source: 'METRICS', metricCounts: { observedCount: 1000, successCount: 1000, failureCount: 0, preExcludedByRule: {} } });
    expect(r.incidentWorthy).toBe(false);
    expect(r.notWorthyReason).toBe('WITHIN_OBJECTIVE');
  });

  it('keeps existing SLI and burn-rate behaviour for the request path', () => {
    const sli = evaluateSli({ serviceId: 'payments-api', source: 'METRICS', metricCounts: { observedCount: 100, successCount: 99, failureCount: 1, preExcludedByRule: {} }, objective: 0.999, exclusionRules: RULES });
    expect(sli.sli).toBeCloseTo(0.99, 5);
    const burn = evaluateBurnRate({ ...base, source: 'METRICS', metricCounts: { observedCount: 100, successCount: 99, failureCount: 1, preExcludedByRule: {} } });
    expect(burn).toBeDefined();
  });
});
