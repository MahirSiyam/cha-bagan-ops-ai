# Telemetry collection and evidence normalization

Pipeline: Kolapata Pay / Scenario Replay → OpenTelemetry Collector → Prometheus / Loki / Tempo → Telemetry ports & adapters (normalize · validate · deduplicate) → Supabase `ops` evidence store.

## Adapter selection

`TELEMETRY_MODE=fixture|live` chooses adapters in `bootstrap/container.js` without changing use cases.

| Port | Live | Fixture |
|------|------|---------|
| MetricsQuery | `prometheus.adapter.js` | `fixture-metrics.adapter.js` |
| LogQuery | `loki.adapter.js` | `fixture-logs.adapter.js` |
| TraceQuery | `tempo.adapter.js` | `fixture-traces.adapter.js` |
| ChangeEvent | git + audit + deployment adapters | same (not via OTel) |
| Clock | `system-clock.adapter.js` | `simulated-clock.adapter.js` (`CLOCK_MODE`) |

Git commits and deployments are **not** assumed to arrive through OpenTelemetry.

## Official fixtures

See `fixtures/README.md`. Official A–H files are currently **missing**.
Replay reports expected paths; it does not invent outcomes.

Synthetic compact JSON used only by unit tests lives under `backend/tests/fixtures/`.

## APIs

Authenticated:

- `POST /api/telemetry/collect`
- `GET /api/telemetry/runs/:runId/evidence`
- `POST /api/telemetry/replay` `{ "scenarioCode": "A" }`

Timestamps are stored UTC and returned with `observedAtBst` (Asia/Dhaka, UTC+6).

## Local observability

```bash
docker compose up -d prometheus loki tempo otel-collector
```

Backend exports OTLP to `OTEL_EXPORTER_OTLP_ENDPOINT` (default `http://127.0.0.1:4318`).
Instrumentation loads in `src/instrumentation.js` before other server modules.
