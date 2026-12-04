# Telemetry architecture (autonomous detection)

How real telemetry (Prometheus metrics, Loki logs) becomes an incident **without any manual
API call**. Scope: R1–R6. Nothing here claims R7–R17.

```
Monitored services ──OpenTelemetry/exporters──▶ Prometheus (metrics, SLI)   ┐
                                              └▶ Loki       (logs, evidence)├─▶ Poll worker (every 15 s)
                                                                            ┘     │
        ┌──────────────────────────────────────────────────────────────────────────┘
        ▼
  PollTelemetry use case ── lease ── plan window ── Prometheus ‖ Loki
        │                                   (fetched independently, each can fail alone)
        ▼
  Normalization (ACL) ─▶ Correlation ─▶ DetectIncidents ─▶ DetectAnomaly (existing engines)
                                                              │
        no incident ◀── exclusions / within objective ◀───────┤
                                                              ▼
                                   create-or-dedupe incident ─▶ auto-investigation (soft-fail)
                                                              ▼
                    Supabase/PostgreSQL ─▶ API ─▶ React dashboard (Live monitoring panel)
```

AI never decides whether an incident exists. Detection is the existing deterministic SLI /
burn-rate / error-budget / anomaly engines. The LLM only runs afterwards, inside the existing
investigation pipeline, and its failure never blocks detection.

## Layers (hexagonal)

| Layer | Responsibility | Files |
|---|---|---|
| Domain (pure) | status classification, redaction, log→observation normalization, aggregate evaluation, correlation, poll window planning, `incidentWorthy` gating | `domain/engines/{http-status-classification,telemetry-redaction,log-request-normalizer,aggregate-telemetry.engine,telemetry-correlation.engine,poll-window}.js` |
| Application | one poll cycle, correlation/detection input ports, auto-investigation, status read model | `application/use-cases/{poll-telemetry,correlate-telemetry,detect-incidents,auto-investigate-incident,get-telemetry-poll-status}.js` + output ports in `application/ports/out/` |
| Driving adapter | scheduling (no overlap), backoff, graceful stop; HTTP read endpoints | `interfaces/workers/telemetry-poll.worker.js`, telemetry/incident/slo controllers |
| Driven adapters | PromQL / LogQL clients (ACL), Postgres + in-memory repositories | `infrastructure/telemetry/{prometheus,loki}.adapter.js`, `infrastructure/database/**` |
| Composition root | wiring from env | `bootstrap/container.js` |

The architecture tests (`backend/tests/architecture/`) still pass: the domain imports nothing
outside `domain/**`; the application imports nothing from infrastructure.

## The telemetry schema contract

The repository contains **no instrumented services**, so there is no pre-existing metric or log
schema to discover. The adapters therefore query a documented contract. Every name is configurable
(`PROM_*`, `LOKI_*` env vars); the defaults follow the OpenTelemetry / Prometheus HTTP conventions.
The adapters never invent a value for a missing label (see "Missing labels").

### Prometheus

| Metric | Type | Labels |
|---|---|---|
| `http_requests_total` | counter | `service`, `status_code`, `route`, `pod`, `version`, `canary` (`true`/`false`), `mesh_rejected` (`true`/`false`), `traffic_source` (`edge`/`internal`), `attempt` |
| `http_request_duration_seconds` | histogram (`_bucket`, `le`) | `service`, `route`, `pod` |

`service` is the SLO service id (`payments-api`, `ledger-service`, …). `traffic_source=edge` maps
to `onEdgePath=true`; `internal` to `false`.

### Loki

One JSON object per request, stream label `service_name` (the label OTLP→Loki produces):

```json
{"level":"error","service":"payments-api","route":"/v1/payments","status_code":503,
 "latency_ms":1210,"request_id":"…","attempt":1,"pod":"payments-api-7f9c","version":"v1",
 "canary":false,"mesh_rejected":false,"traffic_source":"edge","error_message":"…"}
```

Aliases accepted (`service_id`, `endpoint`, `http_status`, `on_edge_path`, …) are listed in
`LOG_FIELD_ALIASES`. Fields outside the allow-list `SAFE_LOG_FIELDS` are dropped before storage.

## Queries actually issued

Prometheus (instant queries at the end of the window, `W` = `TELEMETRY_QUERY_WINDOW_MS` in seconds;
larger windows only when real coverage supports a burn tier):

```promql
# request counts per label set (counter-reset safe)
sum by (status_code,route,pod,version,canary,mesh_rejected,traffic_source,attempt)
    (increase(http_requests_total{service="<svc>"}[Ws]))
# latency
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{service="<svc>"}[Ws])))
histogram_quantile(0.99, sum by (le) (rate(http_request_duration_seconds_bucket{service="<svc>"}[Ws])))
# staleness
max(timestamp(http_requests_total{service="<svc>"}))
# diagnostic: counter resets observed in the window
sum(resets(http_requests_total{service="<svc>"}[Ws]))
```

Loki (`query_range`, `direction=forward`, paginated, bounded by `TELEMETRY_LOG_PAGE_LIMIT` ×
`TELEMETRY_LOG_MAX_PAGES`):

```logql
{service_name="<svc>"} | json | status_code != ""
```

Label values and service names are escaped; configured metric/label names are validated against an
identifier pattern, so neither PromQL nor LogQL can be injected.

## Metrics are authoritative; logs are evidence

| Concern | Rule |
|---|---|
| Counting (SLI, burn, budget) | From Prometheus `increase()` aggregates only. An aggregate series is a **count of requests sharing a label set**, never a request. |
| Per-request observations | Only from Loki request logs that carry every field needed for eligibility. A request id, trace id or observation is **never fabricated from an aggregate**. |
| Same traffic seen by both | Logs are not added on top of metrics (no double counting). When metrics are present they are the single source of counts; logs add context (pods, messages) and are cross-checked (`LOG_METRIC_DIVERGENCE`). |
| Error rate from error logs alone | **Never.** Logs without Prometheus totals give `INSUFFICIENT_EVIDENCE` (`NO_DATA` / `PROMETHEUS_UNAVAILABLE`, with the reason "only error logs are available"). `TELEMETRY_ALLOW_LOG_ONLY_SLI=true` is an explicit opt-in, honoured only when Prometheus has no data and the logs themselves contain successes (`LOGS_ONLY_SLI` warning). |
| Evidence volume | At most `TELEMETRY_MAX_OBSERVATIONS_PER_POLL` (500) logs are persisted per poll, failures and excluded-class requests first; the cut is reported as `OBSERVATIONS_SAMPLED`. Correlation sees all of them. |

### Status classification (policy)

5xx, 408 and 429 are service-side failures. Other 4xx are client errors and count as **good** events
(the service behaved correctly). 1xx–3xx are good. A missing/invalid status is `UNKNOWN` and is never
counted either way. Mesh-local rejections keep the existing `REJECTED` outcome so that the existing
`MESH_LOCAL_REJECTION` rule applies. **Limit:** a service that returns 4xx for its own bugs
under-reports failures; adjust `classifyHttpStatus` if that is your policy.

### Missing labels

A failing series whose label needed by a configured exclusion rule is missing (`canary`,
`mesh_rejected`, `traffic_source`) cannot be classified safely. The aggregate becomes
`INSUFFICIENT_CLASSIFICATION` and **no incident is opened** — it is recorded as insufficient
evidence. `DUPLICATE_RETRY` needs the `attempt` label; without it no retries are excluded and a
reason is recorded.

### Aggregate edge cases

| Situation | Result |
|---|---|
| Counter reset (pod restart) | `increase()` compensates for resets; `resets()` is recorded for diagnosis. |
| No series | `NO_DATA` (insufficient evidence, no incident) |
| Series present, 0 requests | `ZERO_TRAFFIC` (no incident) |
| Newest sample older than `TELEMETRY_STALE_MS` | `STALE` (not trusted) |
| Prometheus/Loki unreachable | Cycle `DEGRADED` (one source) or `FAILED` (both); source health `DOWN`; **no application incident** |
| `increase()` extrapolation | Counts are fractional; the engine rounds per series. Small windows over sparse counters are approximate. |

## Redaction

Applied in the Loki adapter before anything leaves it, and again in the domain normalizer:

- Free text: `Bearer`/`Basic` credentials, `gsk_…` / `sk-…` keys, JWTs, `authorization|api key|secret|password|token = value`, and runs of 13–19 digits (card/account numbers) are replaced.
- Structured fields: only the allow-list survives; keys such as `authorization`, `cookie`, `password`, `card…`, `cvv`, `iban` are dropped even if allow-listed.
- `| json` promotes every JSON field to a stream label; the adapter keeps only the `service_name` stream label.

Redaction is pattern-based and best-effort. Do not log secrets in the first place.

## Persistence (migration `002_autonomous_telemetry.sql`)

| Table / column | Purpose |
|---|---|
| `ops.telemetry_poll_checkpoints` | per (run, service, source) watermark; monotonic (`greatest`), `first_sample_at` write-once |
| `ops.telemetry_poll_executions` | one row per cycle: status, counts, detection summary, warnings, error |
| `ops.telemetry_source_health` | Prometheus/Loki up/down, last success/error, consecutive failures |
| `ops.worker_leases` | cross-instance mutual exclusion per (run, service) |
| `ops.incident_detections` | which bucketed evaluation confirmed/updated an incident (`unique(incident_id, bucket_key)`) |
| `bucket_key` on `sli_evaluations`, `burn_evaluations`, `error_budget_snapshots` | partial unique indexes → idempotent upsert per time bucket |
| indexes | `sli_by_window_end`, `incidents_by_fingerprint`, `poll_exec_by_run`, `poll_exec_by_service` |

Operational tables stay append-only where they already were; RLS is enabled and browser roles have
no grants. SLI/burn/budget history is **never deleted automatically**; retention is an operator
decision (run-scoped, paginated reads: `GET /api/slo/evaluations?runId=&limit=&before=`).

## Dedupe and recurrence

Identity is `slo-anomaly:<serviceId>` within a run. The database enforces one open incident per
fingerprint (`one_open_incident_fingerprint`), so two workers racing both resolve to the same
incident (the loser catches the conflict and reuses it). After resolution a new detection creates a
new incident whose `recurrence_of` points at the resolved one.

## Known limits

- The monitored fleet is not in this repo. The demo emitter (`backend/scripts/demo-telemetry-emitter.js`) stands in for it and is not part of the product.
- Windows shorter than a burn tier cannot evaluate that tier; tiers are evaluated only once real coverage (time since the first sample) spans both of their windows. Early incidents therefore come from `SLI_BELOW_OBJECTIVE`.
- Lease expiry compares the worker's clock with the stored expiry; keep worker clocks NTP-synchronised.
- Tempo traces are not part of detection; an unavailable Tempo shows up as an informational `traces:` warning per cycle.
- Auto-investigation needs the configured reasoning provider; if it is unavailable the incident still exists (status stays `DETECTED`) and the failure is audited (`incident.auto_investigation_failed`).
