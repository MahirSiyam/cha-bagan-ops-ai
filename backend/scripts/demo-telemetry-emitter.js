/**
 * DEMO TELEMETRY EMITTER — a stand-in for the monitored service fleet.
 *
 * The repository contains no instrumented services, so there is nothing for Prometheus and
 * Loki to collect in a local demo. This script plays the role of the fleet:
 *
 *   - exposes Prometheus text metrics at GET /metrics (the schema documented in
 *     docs/telemetry-architecture.md: http_requests_total, http_request_duration_seconds)
 *   - pushes structured JSON request logs to Loki (label service_name)
 *   - lets an operator switch each service's traffic profile at runtime
 *
 * It is NOT part of the product pipeline. Everything downstream of Prometheus/Loki (poll
 * worker, normalization, detection, dedupe, persistence) is the real implementation.
 *
 * Usage:
 *   node scripts/demo-telemetry-emitter.js [--port 9101] [--loki http://127.0.0.1:3100] [--rate 20]
 *
 * Control (no secrets involved):
 *   curl -X POST localhost:9101/control -d '{"service":"payments-api","mode":"outage"}'
 *   Browser / GET link (same effect):
 *     http://127.0.0.1:9101/control?service=gateway-edge&mode=outage
 *   curl localhost:9101/state
 *
 * Modes (payments-api / gateway-edge):  healthy | outage | single-pod | canary | mesh | idle
 * Modes (ledger-service): healthy | internal-errors | idle
 *
 * Tip: Active incidents only increase when a NEW open fingerprint appears.
 * If payments-api already has an open incident, outage on payments-api will NOT
 * bump the count — use gateway-edge outage, or resolve payments first then outage again.
 */
import http from 'node:http';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
}
const PORT = Number(args.get('port') ?? 9101);
const LOKI = (args.get('loki') ?? 'http://127.0.0.1:3100').replace(/\/$/, '');
const RATE = Number(args.get('rate') ?? 20); // requests / second / service
const TICK_MS = 1000;

const SERVICES = {
  'payments-api': {
    onEdge: true,
    pods: ['payments-api-7f9c', 'payments-api-4d2b', 'payments-api-9a1e'],
    route: '/v1/payments',
    mode: 'healthy',
  },
  'gateway-edge': {
    onEdge: true,
    pods: ['gateway-edge-0a1b', 'gateway-edge-0c2d'],
    route: '/edge/proxy',
    mode: 'healthy',
  },
  'ledger-service': {
    onEdge: false,
    pods: ['ledger-service-1a2b'],
    route: '/internal/ledger/post',
    mode: 'healthy',
  },
};

/** @type {Map<string, { labels: Record<string,string>, value: number }>} */
const counters = new Map();
const BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
/** @type {Map<string, { labels: Record<string,string>, buckets: number[], sum: number, count: number }>} */
const histograms = new Map();
/** @type {Map<string, Array<[string, string]>>} */
let logBuffer = new Map();

const labelKey = (labels) => Object.entries(labels).map(([k, v]) => `${k}=${v}`).join(',');
const fmtLabels = (labels) =>
  Object.entries(labels).map(([k, v]) => `${k}="${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',');

function record(service, request) {
  const labels = {
    service,
    status_code: String(request.status),
    route: request.route,
    pod: request.pod,
    version: request.version,
    canary: String(request.canary),
    mesh_rejected: String(request.meshRejected),
    traffic_source: request.onEdge ? 'edge' : 'internal',
    attempt: String(request.attempt),
  };
  const key = labelKey(labels);
  const counter = counters.get(key) ?? { labels, value: 0 };
  counter.value += 1;
  counters.set(key, counter);

  const hLabels = { service, route: request.route, pod: request.pod };
  const hKey = labelKey(hLabels);
  const h = histograms.get(hKey) ?? { labels: hLabels, buckets: BUCKETS.map(() => 0), sum: 0, count: 0 };
  BUCKETS.forEach((le, i) => { if (request.latencySeconds <= le) h.buckets[i] += 1; });
  h.sum += request.latencySeconds;
  h.count += 1;
  histograms.set(hKey, h);

  const lines = logBuffer.get(service) ?? [];
  lines.push([
    `${BigInt(Date.now()) * 1_000_000n + BigInt(lines.length)}`,
    JSON.stringify({
      level: request.status >= 500 ? 'error' : 'info',
      service,
      route: request.route,
      status_code: request.status,
      latency_ms: Math.round(request.latencySeconds * 1000),
      request_id: request.id,
      attempt: request.attempt,
      pod: request.pod,
      version: request.version,
      canary: request.canary,
      mesh_rejected: request.meshRejected,
      traffic_source: request.onEdge ? 'edge' : 'internal',
      error_message: request.error ?? undefined,
    }),
  ]);
  logBuffer.set(service, lines);
}

let seq = 0;
function makeRequest(service, cfg, podIndex, overrides = {}) {
  seq += 1;
  return {
    id: `demo-${Date.now().toString(36)}-${seq}`,
    route: cfg.route,
    pod: cfg.pods[podIndex % cfg.pods.length],
    version: 'v1',
    canary: false,
    meshRejected: false,
    onEdge: cfg.onEdge,
    attempt: 1,
    status: 200,
    latencySeconds: 0.03 + Math.random() * 0.12,
    error: null,
    ...overrides,
  };
}

function tickService(service, cfg) {
  if (cfg.mode === 'idle') return;
  for (let i = 0; i < RATE; i += 1) {
    const pod = i % cfg.pods.length;
    let overrides = {};
    switch (`${service}:${cfg.mode}`) {
      case 'payments-api:outage':
      case 'gateway-edge:outage':
        // Edge-visible 5xx from every pod (most traffic fails).
        if (i % 5 !== 0) overrides = { status: 503, latencySeconds: 1.2, error: 'upstream connect error: connection pool overflow' };
        break;
      case 'payments-api:single-pod':
      case 'gateway-edge:single-pod':
        if (pod === 0) overrides = { status: 500, latencySeconds: 0.9, error: 'pod-local failure: out of file descriptors' };
        break;
      case 'payments-api:canary':
      case 'gateway-edge:canary':
        // 25% canary traffic (v2), all of it failing; stable traffic is healthy.
        if (i % 4 === 0) overrides = { canary: true, version: 'v2', status: 500, latencySeconds: 0.7, error: 'canary build panic' };
        break;
      case 'payments-api:mesh':
      case 'gateway-edge:mesh':
        // Sidecar rejects some requests locally (429) before they reach the service.
        if (i % 3 === 0) overrides = { meshRejected: true, status: 429, latencySeconds: 0.004, error: 'mesh local rate limit' };
        break;
      case 'ledger-service:internal-errors':
        // Internal (non-edge) ledger failures; never user-visible at the edge.
        if (i % 2 === 0) overrides = { status: 500, latencySeconds: 0.4, error: 'ledger write conflict' };
        break;
      default:
        break;
    }
    record(service, makeRequest(service, cfg, pod, overrides));
  }
}

async function flushLogs() {
  const batch = logBuffer;
  logBuffer = new Map();
  if (batch.size === 0) return;
  const streams = [...batch.entries()].map(([service, values]) => ({
    stream: { service_name: service },
    values,
  }));
  try {
    const res = await fetch(`${LOKI}/loki/api/v1/push`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ streams }),
    });
    if (!res.ok) console.error(`loki push failed: HTTP ${res.status} ${await res.text()}`);
  } catch (error) {
    console.error(`loki push error: ${error instanceof Error ? error.message : error}`);
  }
}

function renderMetrics() {
  const out = [];
  out.push('# HELP http_requests_total Total HTTP requests handled (demo emitter).');
  out.push('# TYPE http_requests_total counter');
  for (const c of counters.values()) out.push(`http_requests_total{${fmtLabels(c.labels)}} ${c.value}`);
  out.push('# HELP http_request_duration_seconds Request latency (demo emitter).');
  out.push('# TYPE http_request_duration_seconds histogram');
  for (const h of histograms.values()) {
    BUCKETS.forEach((le, i) => out.push(`http_request_duration_seconds_bucket{${fmtLabels({ ...h.labels, le })}} ${h.buckets[i]}`));
    out.push(`http_request_duration_seconds_bucket{${fmtLabels({ ...h.labels, le: '+Inf' })}} ${h.count}`);
    out.push(`http_request_duration_seconds_sum{${fmtLabels(h.labels)}} ${h.sum}`);
    out.push(`http_request_duration_seconds_count{${fmtLabels(h.labels)}} ${h.count}`);
  }
  return `${out.join('\n')}\n`;
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/metrics') {
    res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
    res.end(renderMetrics());
    return;
  }
  if (req.method === 'GET' && req.url === '/state') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(Object.fromEntries(Object.entries(SERVICES).map(([k, v]) => [k, v.mode]))));
    return;
  }
  // Browser-friendly control: GET /control?service=gateway-edge&mode=outage
  if (req.method === 'GET' && req.url?.startsWith('/control')) {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const service = url.searchParams.get('service');
      const mode = url.searchParams.get('mode');
      if (!service || !mode) throw new Error('query params service and mode are required');
      if (!SERVICES[service]) throw new Error(`unknown service ${service}`);
      SERVICES[service].mode = String(mode);
      console.log(`[emitter] ${service} -> ${mode}`);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          service,
          mode,
          hint:
            service === 'payments-api' && mode === 'outage'
              ? 'If payments-api already has an open incident, Active incidents will stay the same. Use gateway-edge outage to add a second incident.'
              : 'Wait ~15–45s for the next poll detection cycle.',
        }),
      );
    } catch (error) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
    return;
  }
  if (req.method === 'POST' && req.url === '/control') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        const { service, mode } = JSON.parse(body || '{}');
        if (!SERVICES[service]) throw new Error(`unknown service ${service}`);
        SERVICES[service].mode = String(mode);
        console.log(`[emitter] ${service} -> ${mode}`);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ service, mode }));
      } catch (error) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
      }
    });
    return;
  }
  res.writeHead(404);
  res.end();
});

setInterval(() => {
  for (const [service, cfg] of Object.entries(SERVICES)) tickService(service, cfg);
}, TICK_MS);
setInterval(() => { void flushLogs(); }, 2000);

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[emitter] DEMO telemetry emitter on http://127.0.0.1:${PORT} (rate ${RATE}/s/service, loki ${LOKI})`);
});
