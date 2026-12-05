/**
 * Minimal Kolapata Pay OTLP simulator for R7 demos.
 * Emits traces + metrics to the OpenTelemetry Collector over OTLP/HTTP.
 *
 * Usage:
 *   node scripts/otel-kolapata-sim.js [--endpoint http://127.0.0.1:4318] [--fault none|broken-traceparent]
 */
const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i].replace(/^--/, ''), process.argv[i + 1]);
}
const ENDPOINT = (args.get('endpoint') ?? 'http://127.0.0.1:4318').replace(/\/$/, '');
const FAULT = args.get('fault') ?? 'none';
const SERVICE = 'payments-api';

function hex(bytes) {
  return Buffer.from(bytes).toString('hex');
}

function randomId(byteLen) {
  const buf = Buffer.alloc(byteLen);
  for (let i = 0; i < byteLen; i += 1) buf[i] = Math.floor(Math.random() * 256);
  return hex(buf);
}

async function post(path, body) {
  const res = await fetch(`${ENDPOINT}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`OTLP ${path} => ${res.status}: ${text.slice(0, 200)}`);
  }
}

async function emit() {
  const traceId = FAULT === 'broken-traceparent' ? 'not-a-valid-trace-id' : randomId(16);
  const spanId = randomId(8);
  const now = BigInt(Date.now()) * 1_000_000n;

  await post('/v1/traces', {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: 'service.name', value: { stringValue: SERVICE } },
            { key: 'service.instance.id', value: { stringValue: 'payments-api-7f9c' } },
            { key: 'deployment.environment', value: { stringValue: 'local' } },
          ],
        },
        scopeSpans: [
          {
            spans: [
              {
                traceId,
                spanId,
                name: 'POST /v1/payments',
                kind: 2,
                startTimeUnixNano: now.toString(),
                endTimeUnixNano: (now + 25_000_000n).toString(),
                attributes: [
                  { key: 'http.request.method', value: { stringValue: 'POST' } },
                  { key: 'http.response.status_code', value: { intValue: 503 } },
                  { key: 'url.path', value: { stringValue: '/v1/payments' } },
                ],
                status: { code: 2, message: 'error' },
              },
            ],
          },
        ],
      },
    ],
  });

  await post('/v1/metrics', {
    resourceMetrics: [
      {
        resource: {
          attributes: [{ key: 'service.name', value: { stringValue: SERVICE } }],
        },
        scopeMetrics: [
          {
            metrics: [
              {
                name: 'http_requests_total',
                sum: {
                  aggregationTemporality: 2,
                  isMonotonic: true,
                  dataPoints: [
                    {
                      asInt: '1',
                      timeUnixNano: now.toString(),
                      attributes: [
                        { key: 'status_code', value: { stringValue: '503' } },
                        { key: 'route', value: { stringValue: '/v1/payments' } },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
  });

  console.log(`[otel-sim] emitted to ${ENDPOINT} fault=${FAULT} service=${SERVICE}`);
}

emit().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
