# Telemetry poll worker

The poll worker detects incidents from real Prometheus and Loki data on a timer. It replaces the
"someone must call the API" step. It is a driving adapter
(`backend/src/interfaces/workers/telemetry-poll.worker.js`) around the `PollTelemetry` use case.

## Turn it on

Requires `TELEMETRY_MODE=live` (fixture mode records `SKIPPED_FIXTURE_MODE` cycles and collects nothing).

```bash
# backend/.env
TELEMETRY_MODE=live
PROMETHEUS_URL=http://127.0.0.1:9090
LOKI_URL=http://127.0.0.1:3100
TELEMETRY_POLL_ENABLED=true
AUTO_DETECTION_ENABLED=true
```

```bash
npm run db:migrate:002 --workspace=backend   # once; additive and idempotent
npm run start --workspace=backend
```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `TELEMETRY_POLL_ENABLED` | `false` | start the worker with the API process |
| `TELEMETRY_POLL_INTERVAL_MS` | `15000` | delay between the end of one cycle and the start of the next |
| `TELEMETRY_QUERY_WINDOW_MS` | `60000` | metric window and first-poll log window |
| `TELEMETRY_QUERY_OVERLAP_MS` | `5000` | re-read this much already-processed time (late samples) |
| `TELEMETRY_REQUEST_TIMEOUT_MS` | `10000` | per-request timeout to Prometheus/Loki (retry budget, circuit breaker and bulkhead are inherited from the HTTP client) |
| `TELEMETRY_MAX_CATCHUP_MS` | `3600000` | upper bound of one log range after downtime; an older gap is reported as `TELEMETRY_GAP` |
| `TELEMETRY_STALE_MS` | `60000` | newest sample older than this ⇒ `STALE` |
| `TELEMETRY_BACKOFF_MAX_MS` | `300000` | cap of the per-service exponential backoff |
| `TELEMETRY_LEASE_TTL_MS` | `45000` | cross-instance lock lifetime |
| `TELEMETRY_SLI_BUCKET_MS` | `60000` | SLI/burn/budget persistence bucket (same bucket ⇒ upsert) |
| `TELEMETRY_POLL_SERVICE_IDS` | active on-edge services | comma-separated service ids to poll |
| `TELEMETRY_POLL_RUN_ID` | newest `RUNNING` LIVE run, else a new one | run that polled telemetry belongs to |
| `TELEMETRY_LOG_PAGE_LIMIT` / `TELEMETRY_LOG_MAX_PAGES` | `1000` / `10` | Loki pagination bounds |
| `TELEMETRY_MAX_OBSERVATIONS_PER_POLL` | `500` | request logs persisted as evidence per poll |
| `TELEMETRY_ALLOW_LOG_ONLY_SLI` | `false` | opt-in SLI from logs when Prometheus has no data |
| `AUTO_DETECTION_ENABLED` | `true` | run detection after each poll (`false`: collect only) |
| `AUTO_DETECTION_MIN_ELIGIBLE_REQUESTS` | `1` | minimum eligible requests before an incident is justified |
| `AUTO_INVESTIGATION_ENABLED` | `true` | investigate newly created incidents (existing R2 use case) |
| `AUTO_PLAN_PROPOSAL_ENABLED` | `false` | after attribution, also run blast radius → severity → propose (never executes) |
| `PROM_*`, `LOKI_*` | see `.env.example` | metric / label names (schema contract) |

## One cycle (per run × service)

1. **Lease** `telemetry-poll:<run>:<service>` (`ops.worker_leases`). Not acquired ⇒ `SKIPPED_LOCKED`. Holding it also lets the cycle close executions a crashed worker left `RUNNING`.
2. **Plan the window** from the persisted Loki checkpoint: `[watermark − overlap, now]`, capped at `TELEMETRY_MAX_CATCHUP_MS`; first poll covers one query window.
3. **Fetch Prometheus and Loki independently.** One failing does not discard the other.
4. **Normalize and persist evidence**: logs → observations through the existing `collectObservations` path (idempotent by observation key); one `METRIC` evidence record is stored per bucket when eligible failures exist.
5. **Correlate** (metrics authoritative, logs contextual, no double counting).
6. **Detect** through the existing engines (`DetectAnomaly`) with bucketed idempotent persistence and incident dedupe.
7. **Auto-investigate** only when an incident was created in this cycle (soft-fail).
8. **Advance checkpoints** only for sources that answered. A truncated log read advances only to the newest line actually read.
9. **Record the execution** (`ops.telemetry_poll_executions`) and release the lease.

| Execution status | Meaning |
|---|---|
| `SUCCEEDED` | both sources answered and detection ran (an incident may or may not exist) |
| `INSUFFICIENT_EVIDENCE` | data could not support a decision (e.g. missing classification labels); **no incident** |
| `DEGRADED` | one source failed; the other was still processed |
| `FAILED` | both sources failed or the cycle threw; **no application incident** |
| `SKIPPED_LOCKED` / `SKIPPED_NO_SLO` / `SKIPPED_FIXTURE_MODE` | not run, and why |

A source outage is **degraded health, not an incident**: the worker never turns "I cannot see" into
"the application is down".

## Scheduling guarantees

- **No overlap.** The next cycle is scheduled after the previous one finishes (`setTimeout` chain, not `setInterval`). A cycle slower than the interval simply delays the next one.
- **Backoff.** After a `FAILED`/`DEGRADED` cycle a service is skipped for `min(max, interval·2^n)` plus ≤20 % jitter; success resets it. Other services keep polling.
- **Graceful shutdown.** `SIGINT`/`SIGTERM` stop scheduling and wait (bounded) for the in-flight cycle before the HTTP server closes.
- **Multi-instance safety.** Leases make two workers on the same run/service mutually exclusive; the database also enforces one open incident per fingerprint, monotonic checkpoints and idempotent bucket upserts, so a lease expiring mid-cycle cannot create duplicates.
- **Restart recovery.** Checkpoints and the live run are persisted; a restarted worker resumes from the checkpoint (re-reading only the overlap) and reuses the newest `RUNNING` LIVE run.
- **Late telemetry.** Logs arriving within the overlap are ingested by the next cycle; duplicates collapse on the observation key. Samples later than the overlap are not re-read (limit; raise `TELEMETRY_QUERY_OVERLAP_MS` for slow log pipelines).
- **Cycle duration.** Detection latency ≈ scrape interval + poll interval + cycle time. With a remote database a cycle took ≈ 4–5 s per service in verification.

## Observing it

`GET /api/telemetry/poll/status` (authenticated) powers the **Live monitoring** panel on the Overview
and Error Monitoring pages: worker running/stopped, Prometheus and Loki health with last error,
last poll / next poll / last detection, active incidents, recent failures, and insufficient-evidence
warnings. It reads persisted state and shows "off" / "unavailable" honestly.

`GET /api/incidents/:id/detections` lists the bucketed detections that confirmed an incident
(signals, SLI evaluation id, evidence ids, the PromQL/LogQL used).

## Demo setup (no docker required)

The monitored fleet is not part of this repository. For a local demo the emitter plays that role;
everything downstream of Prometheus/Loki is the real implementation.

```bash
# 1. Prometheus (scrapes the emitter) and Loki — configs live in observability/local/
prometheus --config.file=observability/local/prometheus-local.yml --web.listen-address=127.0.0.1:9090
loki -config.file=observability/local/loki-local.yml          # run from a scratch dir (writes ./data/loki)

# 2. Demo emitter: /metrics for Prometheus + JSON logs pushed to Loki
node backend/scripts/demo-telemetry-emitter.js --port 9101 --loki http://127.0.0.1:3100

# 3. Backend with the worker (see "Turn it on")

# 4. Create failures; the worker detects them within one or two poll cycles
curl -X POST localhost:9101/control -d '{"service":"payments-api","mode":"outage"}'
curl -X POST localhost:9101/control -d '{"service":"payments-api","mode":"healthy"}'
```

Modes — `payments-api`: `healthy`, `outage` (edge 5xx), `single-pod`, `canary` (failing canary only),
`mesh` (mesh-local 429), `idle`; `ledger-service`: `healthy`, `internal-errors`, `idle`.

To start from a clean state use `npm run db:seed -- --reset --workspace=backend`.
> **Warning:** `--reset` deletes and recreates demo data. Never run it against a production database.

After a real failure has passed, give the metric window time to drain (≥ `TELEMETRY_QUERY_WINDOW_MS`)
before judging the next scenario: Prometheus still reports the old failures inside the window, and
the worker will (correctly) keep reporting them.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Panel says "Autonomous detection is off" | `TELEMETRY_POLL_ENABLED` is not `true` |
| "Telemetry mode is not live" / `SKIPPED_FIXTURE_MODE` | set `TELEMETRY_MODE=live` |
| Prometheus `DOWN` | wrong `PROMETHEUS_URL`, Prometheus not running, or the circuit breaker is open (it closes by itself after a cool-down) |
| `NO_DATA` | no series for `service="<id>"`: the metric/label names differ from the contract — set `PROM_*` |
| `INSUFFICIENT_CLASSIFICATION` | failing series lack `canary` / `mesh_rejected` / `traffic_source`; add the labels |
| `STALE` | scrape stopped or the service is silent for longer than `TELEMETRY_STALE_MS` |
| `INSUFFICIENT_LOG_FIELDS` | logs lack route/status/canary/mesh/traffic-source fields (logs are skipped as evidence, never guessed) |
| `LOKI_TRUNCATED` | more log lines than page limit × max pages; the checkpoint stays at the newest line read, raise the bounds or lower the interval |
| `LOG_METRIC_DIVERGENCE` | logs show failures that Prometheus does not (scrape lag, or counters not incremented) |
| `SKIPPED_NO_SLO` | the service has no active SLO configuration |
| `traces: …` warnings | Tempo is not reachable; informational |
| No incident although traffic is failing | check the exclusions: canary, mesh-local, off-edge, duplicate retries, and 4xx (good events by policy) |
