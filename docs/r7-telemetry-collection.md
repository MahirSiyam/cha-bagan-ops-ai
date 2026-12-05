# R7 — Advanced OpenTelemetry Collection and Fault-Tolerant Telemetry Pipeline

## Scope

R7 adds a real OpenTelemetry Collector pipeline, signal normalization ACL, collection
health / quality events / gaps, fault injection for the four mandatory faults, and a
Telemetry Health dashboard. **R1–R6 domain engines are reused, not rewritten.**
R8+ are not implemented.

## Architecture

```text
Instrumented services / otel-kolapata-sim / demo-emitter
        │ OTLP gRPC/HTTP (+ Prom scrape via Collector receiver)
        ▼
OpenTelemetry Collector (contrib 0.114)
  processors: memory_limiter → resource → transform → (tail_sampling traces only) → batch
        ├─ metrics ─▶ Prometheus exporter :8889  ─scraped-by─▶ Prometheus
        ├─ logs    ─▶ Loki OTLP
        └─ traces  ─▶ Tempo OTLP
        │
        ▼
Backend adapters (MetricsQuery / LogQuery / TraceQuery / CollectorHealth)
        │ ACL normalizers + observation identity
        ▼
Supabase: observations, quality events, gaps, health snapshots, collection runs
        ▼
GET /api/v1/telemetry/*  +  Telemetry Health UI
```

Hexagonal boundaries are unchanged: domain has no OTel/pg/HTTP imports; adapters are
wired only in `bootstrap/container.js`.

## Collector

- Config: `observability/otel/otel-collector.yaml`
- Compose: `docker-compose.yml` (image `otel/opentelemetry-collector-contrib:0.114.0`)
- Health: `http://127.0.0.1:13133/`
- OTLP: `4317` (gRPC), `4318` (HTTP)
- Tail sampling retains ERROR / HTTP 5xx traces + 10% baseline
- Prometheus receiver scrapes the demo fleet (`host.docker.internal:9101`) — **not** `:8889`
- Prometheus *server* scrapes only the Collector exporter (no duplicate fleet scrape)

## Database

Migration: `supabase/migrations/003_r7_telemetry_collection.sql`

```bash
npm run db:migrate:003 --workspace=backend
```

Tables: `telemetry_sources`, `telemetry_collection_runs`, `telemetry_health_snapshots`,
`telemetry_quality_events`, `telemetry_ingestion_checkpoints`, `telemetry_gaps`.

## API (authenticated)

| Method | Path |
|--------|------|
| GET | `/api/v1/telemetry/health` |
| GET | `/api/v1/telemetry/sources` |
| GET | `/api/v1/telemetry/quality` |
| GET | `/api/v1/telemetry/gaps` |
| GET | `/api/v1/telemetry/collection-runs` |
| GET | `/api/v1/telemetry/quality-events` |
| POST | `/api/v1/telemetry/faults/:fault` (simulation; `TELEMETRY_FAULT_INJECTION_ENABLED`) |

Faults: `broken-traceparent`, `split-tail-sampler`, `dropped-exemplars`, `collector-outage-gap`.

## Frontend

Lab → **Telemetry Health** (`/telemetry-health`): collector + backend statuses, freshness,
quality events, gaps, outage/recovery timeline, degraded-mode banner.

## Fault drills

See `observability/fault-tests/README.md`.

Collector outage (≥90s):

```bash
docker compose up -d
docker compose stop otel-collector
# wait ≥90s — platform DEGRADED, attribution gated, history still readable
docker compose start otel-collector
# RECOVERING until freshness window elapses, then NORMAL
```

We **do not** claim zero telemetry loss unless a drill demonstrates it.

## Local demo emitters

| Script | Role |
|--------|------|
| `backend/scripts/demo-telemetry-emitter.js` | Prom `/metrics` + Loki push (R1–R6 live poll) |
| `backend/scripts/otel-kolapata-sim.js` | OTLP traces/metrics → Collector (R7) |
| `backend/src/instrumentation.js` | Backend self-instrumentation → OTLP |

## Env

| Variable | Default |
|----------|---------|
| `OTEL_COLLECTOR_HEALTH_URL` | `http://127.0.0.1:13133` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://127.0.0.1:4318` |
| `TELEMETRY_FAULT_INJECTION_ENABLED` | `true` |
| `TELEMETRY_RECOVERING_WINDOW_MS` | `120000` |

## Known limitations

- Full 90s live Collector outage is an operator drill (`docker compose stop`); automated
  suite uses controlled probes / in-memory fakes for CI (not a substitute for the live drill).
- Demo emitter still pushes logs directly to Loki; OTLP logs from the simulator are optional.
- Tempo `/ready` behaviour varies by version; adapter falls back to search.
- Trace-affine routing for multi-Collector scale is documented, not provisioned in compose
  (single Collector replica locally).
