# R8 — Advanced SLO Evaluation, Latency Monitoring and Merchant-Level Reliability

## Scope

Extends the R1 SLO evaluation engine (does **not** replace it) with:

- 72-hour one-minute counter evaluation (4,320 buckets)
- Counter-delta / reset handling
- Telemetry coverage and no-data alerts
- Independent latency SLI
- Per-merchant reliability (synthetic IDs)
- Configurable low-traffic guard
- Occurrences and Timeslices budgeting strategies
- Four multi-window burn tiers (reuse R1 tiers)
- OpenSLO export
- `/api/v1/slo`, `/api/v1/merchants`, `/api/v1/alerts`

R9 evidence correlation is documented in `docs/r9-evidence-correlation.md`. R10+ is **not** implemented.

## Architecture

| Concern | Layer | Module |
|--------|--------|--------|
| Counter deltas / resets | Domain | `counter-delta.engine.js` |
| Coverage / no-data | Domain | `telemetry-coverage.engine.js` |
| Availability SLI | Domain | `sli.engine.js` (R1, reused) |
| Latency SLI | Domain | `latency-sli.engine.js` |
| Merchant SLI | Domain | `merchant-sli.engine.js` |
| Burn tiers + low-traffic hold | Domain | `burn-rate.engine.js` (extended) |
| Occurrences / Timeslices | Domain | `budgeting-strategies.js` |
| Low-traffic policy | Domain | `low-traffic.policy.js` |
| Historical orchestration | Domain | `historical-slo.engine.js` |
| Evaluate + persist + alerts | Application | `evaluate-historical-slo.js` |
| OpenSLO export | Infrastructure | `openslo-export.adapter.js` |
| HTTP | Interfaces | `advanced-slo-routes.js` |
| Composition | Bootstrap | `container.js` |

Domain engines remain pure JavaScript with no LLM, SQL, or telemetry SDK imports.

## Defaults (documented product choices)

| Setting | Default | Notes |
|---------|---------|--------|
| `minEligibleRequests` | **20** | Low-traffic guard — **not** claimed as an official challenge threshold |
| `longerWindowSeconds` | 3600 | Hold ordinary burn; prefer longer-window review |
| `minCoveragePercent` | 80 | Below → `PARTIAL` |
| `freshnessMs` | 120000 | Stale last observation → not “fresh recovery” |
| `sliceDurationSeconds` | 60 | Timeslices |
| Latency objective (UI demo) | 0.99 | Configurable via API / config |
| Burn tiers | 14.4× / 6× / 3× / 1× | Same as R1 `DEFAULT_BURN_TIERS` |

## Evaluation statuses

`VALID` · `PARTIAL` · `NO_DATA` · `LOW_TRAFFIC` · `INVALID_DATA` (plus merchant labels `BREACHED` / `HEALTHY`)

Missing telemetry is **never** treated as zero requests or perfect availability.

## Merchant M-1007 demonstration

Synthetic merchant `M-1007` can fail 100% of its eligible requests while request-weighted aggregate availability remains healthy. Aggregate SLI uses underlying eligible counts — **not** an unweighted average of merchant SLIs.

## OpenSLO export limitations

Custom exclusion rules, low-traffic, coverage/freshness/no-data policies, timeslice conditions, and burn tiers are preserved as `metadata.annotations` (`cha-bagan.ops/*`). They are not silently dropped; OpenSLO has no native fields for them.

## Database

Migration `supabase/migrations/004_r8_advanced_slo.sql` adds merchants, counter samples, config versioning, timeslice evaluations, SLO alerts, and extends `sli_evaluations` / `burn_evaluations` / `slo_configs`. Existing evidence and audit rows are retained.

## APIs

- `GET/PATCH /api/v1/slo…`
- `POST /api/v1/slo/evaluate-historical`
- `GET /api/v1/merchants…`
- `GET /api/v1/alerts`

Legacy R1 routes under `/api/slo/*` remain.

## Known limitations

- Full 72h Prom scrape replay depends on available fixtures / live metrics; engines support 4320 buckets but do not invent official fixture minutes.
- SLO alert listing for merchants is cache/DB backed after evaluation; cold start returns empty until evaluate-historical runs.
- Config PATCH R8 fields are accepted at the HTTP edge; persistence of new columns depends on repository mapping (versioned `slo_configs` columns exist in migration 004).
- Frontend merchant IDs on fixture replay are synthetic labels for demo when observations lack `merchant_id`.
- Error budget for a 72h dataset correctly reports `INSUFFICIENT_DATA` for a 30-day window unless simulation assumptions are explicit.

## Verification

Run: `cd backend && npm test -- tests/unit/r8-advanced-slo.test.js tests/unit/r1-slo-engines.test.js tests/architecture`
