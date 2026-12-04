import { describe, expect, it } from 'vitest';
import { createPrometheusAdapter } from '../../src/infrastructure/telemetry/prometheus.adapter.js';
import { createLokiAdapter } from '../../src/infrastructure/telemetry/loki.adapter.js';

/**
 * Adapter tests use an injected fake HTTP client (no network). They verify the generated
 * PromQL/LogQL, response normalization, pagination, redaction and failure behaviour.
 * They are NOT live-integration tests.
 */

const decoded = (url) => {
  const u = new URL(url);
  return { path: u.pathname, params: Object.fromEntries(u.searchParams.entries()) };
};

describe('prometheus adapter: queryAggregate', () => {
  const promResponse = (result) => ({ status: 'success', data: { resultType: 'vector', result } });

  it('builds counter-reset-safe PromQL and parses label sets into aggregate series', async () => {
    const seen = [];
    const adapter = createPrometheusAdapter({
      baseUrl: 'http://prom',
      http: {
        async getJson(url) {
          const { path, params } = decoded(url);
          seen.push({ path, query: params.query, time: params.time });
          if (params.query.startsWith('sum by')) {
            return promResponse([
              { metric: { status_code: '500', route: '/pay', pod: 'p1', canary: 'false', mesh_rejected: 'false', traffic_source: 'edge', attempt: '1' }, value: [1, '12.4'] },
              { metric: { status_code: '200', route: '/pay', pod: 'p1', canary: 'false', mesh_rejected: 'false', traffic_source: 'edge', attempt: '1' }, value: [1, '88'] },
              { metric: { status_code: '200', route: '/pay' }, value: [1, '3'] }, // labels missing
            ]);
          }
          if (params.query.startsWith('max(timestamp')) return promResponse([{ metric: {}, value: [1, '1780653599'] }]);
          if (params.query.startsWith('sum(resets')) return promResponse([{ metric: {}, value: [1, '2'] }]);
          if (params.query.includes('0.95')) return promResponse([{ metric: {}, value: [1, '0.42'] }]);
          return promResponse([]); // p99 has no samples
        },
      },
    });

    const agg = await adapter.queryAggregate({
      service: 'payments-api', to: '2026-12-05T10:00:00.000Z', windowSeconds: 60,
    });

    const requests = seen.find((s) => s.query.startsWith('sum by'));
    expect(requests.path).toBe('/api/v1/query');
    expect(requests.query).toContain('increase(http_requests_total{service="payments-api"}[60s])');
    expect(Number(requests.time)).toBe(Date.parse('2026-12-05T10:00:00.000Z') / 1000);
    expect(agg.queries.requests).toBe(requests.query);

    expect(agg.series).toHaveLength(3);
    expect(agg.series[0]).toMatchObject({ status: 500, canary: false, meshRejected: false, onEdgePath: true, attempt: 1, requests: 12.4 });
    // Missing labels stay null (unknown) - never defaulted to a safe value.
    expect(agg.series[2]).toMatchObject({ canary: null, meshRejected: null, onEdgePath: null, attempt: null });
    expect(agg.latency).toEqual({ p95Seconds: 0.42, p99Seconds: null });
    expect(agg.counterResets).toBe(2);
    expect(agg.lastSampleAt).toBe(new Date(1780653599 * 1000).toISOString());
  });

  it('degrades gracefully when only the secondary queries fail, but throws when requests fail', async () => {
    const partial = createPrometheusAdapter({
      baseUrl: 'http://prom',
      http: {
        async getJson(url) {
          const { params } = decoded(url);
          if (params.query.startsWith('sum by')) return promResponse([{ metric: { status_code: '200' }, value: [1, '5'] }]);
          throw new Error('timeout');
        },
      },
    });
    const agg = await partial.queryAggregate({ service: 's', to: '2026-12-05T10:00:00.000Z', windowSeconds: 30 });
    expect(agg.latency).toEqual({ p95Seconds: null, p99Seconds: null });
    expect(agg.lastSampleAt).toBeNull();

    const down = createPrometheusAdapter({
      baseUrl: 'http://prom',
      http: { async getJson() { throw new Error('ECONNREFUSED'); } },
    });
    await expect(down.queryAggregate({ service: 's', to: '2026-12-05T10:00:00.000Z', windowSeconds: 30 })).rejects.toThrow('ECONNREFUSED');
  });

  it('returns an empty series list (NO_DATA) when Prometheus has no matching series', async () => {
    const adapter = createPrometheusAdapter({
      baseUrl: 'http://prom',
      http: { async getJson() { return promResponse([]); } },
    });
    const agg = await adapter.queryAggregate({ service: 's', to: '2026-12-05T10:00:00.000Z', windowSeconds: 30 });
    expect(agg.series).toEqual([]);
  });

  it('treats a non-success Prometheus payload as an error', async () => {
    const adapter = createPrometheusAdapter({
      baseUrl: 'http://prom',
      http: { async getJson() { return { status: 'error', error: 'bad query' }; } },
    });
    await expect(adapter.queryAggregate({ service: 's', to: '2026-12-05T10:00:00.000Z', windowSeconds: 30 })).rejects.toThrow('bad query');
  });

  it('escapes label values and rejects unsafe configured identifiers (no PromQL injection)', async () => {
    let query = '';
    const adapter = createPrometheusAdapter({
      baseUrl: 'http://prom',
      http: { async getJson(url) { query = decoded(url).params.query; return promResponse([]); } },
    });
    await adapter.queryAggregate({ service: 'x"} or vector(1) #', to: '2026-12-05T10:00:00.000Z', windowSeconds: 30 });
    expect(query).toContain('service="x\\"} or vector(1) #"');
    expect(() => createPrometheusAdapter({ baseUrl: 'http://p', schema: { requestsMetric: 'a}b' } })).toThrow();
  });

  it('uses the configured schema and run label when present', async () => {
    let query = '';
    const adapter = createPrometheusAdapter({
      baseUrl: 'http://prom',
      schema: { requestsMetric: 'app_requests_total', labels: { service: 'svc', run: 'run_id' } },
      http: { async getJson(url) { const q = decoded(url).params.query; if (q.startsWith('sum by')) query = q; return promResponse([]); } },
    });
    await adapter.queryAggregate({ service: 'a', runId: 'r1', to: '2026-12-05T10:00:00.000Z', windowSeconds: 60 });
    expect(query).toContain('app_requests_total{svc="a",run_id="r1"}');
  });

  it('health() reports UP/DOWN', async () => {
    const up = createPrometheusAdapter({ baseUrl: 'http://p', http: { async getJson() { return { status: 'success' }; } } });
    expect((await up.health()).status).toBe('UP');
    const down = createPrometheusAdapter({ baseUrl: 'http://p', http: { async getJson() { throw new Error('refused'); } } });
    const h = await down.health();
    expect(h.status).toBe('DOWN');
    expect(h.error).toBe('refused');
  });
});

describe('loki adapter: queryRequests', () => {
  const nsOf = (ms) => `${BigInt(ms) * 1_000_000n}`;
  const T = Date.parse('2026-12-05T10:00:00.000Z');
  const line = (obj) => JSON.stringify(obj);
  const lokiFake = (lines, { onCall } = {}) => ({
    async getJson(url) {
      const { params } = decoded(url);
      onCall?.(params);
      const start = BigInt(params.start);
      const end = BigInt(params.end);
      const limit = Number(params.limit);
      const matching = lines
        .filter((l) => BigInt(l.ts) >= start && BigInt(l.ts) <= end)
        .sort((a, b) => (BigInt(a.ts) < BigInt(b.ts) ? -1 : 1))
        .slice(0, limit);
      return {
        status: 'success',
        data: { resultType: 'streams', result: [{ stream: { service_name: 'payments-api' }, values: matching.map((m) => [m.ts, m.line]) }] },
      };
    },
  });

  it('issues a bounded LogQL range query and returns canonical, de-duplicated entries', async () => {
    let params;
    const entries = [
      { ts: nsOf(T + 1000), line: line({ route: '/pay', status_code: 500, canary: false, mesh_rejected: false, traffic_source: 'edge', request_id: 'r1' }) },
      { ts: nsOf(T + 2000), line: line({ route: '/pay', status_code: 200, canary: false, mesh_rejected: false, traffic_source: 'edge', request_id: 'r2' }) },
      { ts: nsOf(T + 3000), line: 'not json' },
    ];
    const adapter = createLokiAdapter({ baseUrl: 'http://loki', http: lokiFake(entries, { onCall: (p) => { params ??= p; } }) });
    const res = await adapter.queryRequests({ service: 'payments-api', from: new Date(T).toISOString(), to: new Date(T + 10_000).toISOString() });
    expect(params.query).toBe('{service_name="payments-api"} | json | status_code != ""');
    expect(params.direction).toBe('forward');
    expect(res.entries).toHaveLength(2);
    expect(res.malformed).toBe(1);
    expect(res.truncated).toBe(false);
    expect(res.entries[0].fields.status_code).toBe(500);
  });

  it('paginates past the page limit without losing or duplicating lines', async () => {
    const entries = Array.from({ length: 7 }, (_, i) => ({
      ts: nsOf(T + 1000 + i * 10),
      line: line({ route: '/pay', status_code: 200, canary: false, mesh_rejected: false, traffic_source: 'edge', request_id: `r${i}` }),
    }));
    const adapter = createLokiAdapter({ baseUrl: 'http://loki', schema: { pageLimit: 3, maxPages: 10 }, http: lokiFake(entries) });
    const res = await adapter.queryRequests({ service: 'payments-api', from: new Date(T).toISOString(), to: new Date(T + 60_000).toISOString() });
    expect(res.entries.map((e) => e.fields.request_id)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6']);
    expect(res.pages).toBeGreaterThan(1);
    expect(res.truncated).toBe(false);
  });

  it('flags truncation (and exposes the newest timestamp read) when the page budget is exhausted', async () => {
    const entries = Array.from({ length: 20 }, (_, i) => ({
      ts: nsOf(T + 1000 + i * 10),
      line: line({ route: '/pay', status_code: 200, canary: false, mesh_rejected: false, traffic_source: 'edge', request_id: `r${i}` }),
    }));
    const adapter = createLokiAdapter({ baseUrl: 'http://loki', schema: { pageLimit: 3, maxPages: 2 }, http: lokiFake(entries) });
    const res = await adapter.queryRequests({ service: 'payments-api', from: new Date(T).toISOString(), to: new Date(T + 60_000).toISOString() });
    expect(res.truncated).toBe(true);
    expect(res.lastTimestamp).not.toBeNull();
    expect(Date.parse(res.lastTimestamp)).toBeLessThan(T + 1000 + 19 * 10);
  });

  it('redacts secrets, auth headers and card numbers, and drops non-allow-listed fields', async () => {
    const entries = [{
      ts: nsOf(T + 1000),
      line: line({
        route: '/pay', status_code: 502, canary: false, mesh_rejected: false, traffic_source: 'edge',
        error_message: 'upstream failed Authorization: Bearer abc.def.ghi card 4111111111111111 key gsk_abcdefghijklmnopqrstuvwxyz123456',
        authorization: 'Bearer top-secret',
        card_number: '4111111111111111',
        password: 'hunter2',
      }),
    }];
    const adapter = createLokiAdapter({ baseUrl: 'http://loki', http: lokiFake(entries) });
    const res = await adapter.queryRequests({ service: 'payments-api', from: new Date(T).toISOString(), to: new Date(T + 5_000).toISOString() });
    const dump = JSON.stringify(res.entries);
    for (const secret of ['abc.def.ghi', '4111111111111111', 'gsk_abcdefghijklmnopqrstuvwxyz123456', 'top-secret', 'hunter2']) {
      expect(dump).not.toContain(secret);
    }
    expect(res.entries[0].fields).not.toHaveProperty('authorization');
    expect(res.entries[0].fields).not.toHaveProperty('password');
    expect(res.entries[0].fields).not.toHaveProperty('card_number');
  });

  it('propagates endpoint failure and non-success payloads', async () => {
    const down = createLokiAdapter({ baseUrl: 'http://loki', http: { async getJson() { throw new Error('ECONNREFUSED'); } } });
    await expect(down.queryRequests({ service: 's', from: new Date(T).toISOString(), to: new Date(T + 1000).toISOString() })).rejects.toThrow('ECONNREFUSED');
    const bad = createLokiAdapter({ baseUrl: 'http://loki', http: { async getJson() { return { status: 'error', error: 'parse error' }; } } });
    await expect(bad.queryRequests({ service: 's', from: new Date(T).toISOString(), to: new Date(T + 1000).toISOString() })).rejects.toThrow('parse error');
  });

  it('escapes the service name inside LogQL', async () => {
    let q = '';
    const adapter = createLokiAdapter({ baseUrl: 'http://loki', http: { async getJson(url) { q = decoded(url).params.query; return { status: 'success', data: { result: [] } }; } } });
    await adapter.queryRequests({ service: 'a"} | json #', from: new Date(T).toISOString(), to: new Date(T + 1000).toISOString() });
    expect(q).toContain('service_name="a\\"} | json #"');
  });
});
