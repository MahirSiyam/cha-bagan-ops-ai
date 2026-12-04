# Testing guide — seeded Supabase demo data (R1–R6)

Everything below runs against your real Supabase project with deterministic **demo data** created by
`backend/scripts/seed-demo.js`. Nothing here claims R7–R17.

## 1. One-time and between-session commands

```bash
cd backend
npm run db:migrate           # once (schema)
npm run db:seed              # first seed; idempotent (does nothing if demo-v1 exists)
npm run db:seed -- --reset   # RESTORE pristine demo state + fresh timestamps
```

- `--reset` deletes **only** runs tagged `assumptions.seed = true` (and whatever testing created on
  them: approvals, executions, closures, audit rows), then re-seeds. Your own non-seed runs and users
  are never touched. Append-only triggers are disabled only for that delete, inside one transaction.
- Run `--reset` whenever you have consumed a scenario (e.g. executed F) or **before every judge demo**:
  two seeded states are time-boxed (see §4).
- Needs the owner `DATABASE_URL` and at least one active `ops.operator_profiles` row (log in once via
  the UI first). Historical seeded approvals/executions are attributed to that operator.
- IDs are deterministic (`uuid` derived from the batch name), so the IDs below are stable across `--reset`.

## 2. What is seeded

Built from `fixtures/official/A–H`, time-shifted so the fixture window starts **6 minutes before seed
time** (default investigation window and the 30-minute recent-human-change guard both work).

| Scenario | Service | Demo state | Incident ID | Purpose |
|---|---|---|---|---|
| A | payments-api | `DETECTED` | `0dc40f09-4d21-56ae-af54-d843b54c542c` | Live **Investigate** (LLM) — has metric, log, trace, config-revision evidence |
| B | payments-api | `DETECTED` | `7dad3a68-a872-55a8-a114-463534ebae3e` | Canary exclusions, blast radius |
| C | payments-api | `DETECTED` | `2921095a-71f2-5832-a752-1cd2b6a7076c` | Mesh-rejected traffic excluded |
| D | payments-api | `VERIFYING` + PASSED verification | `34dc1a9e-e4fc-5aee-adcb-b19c26459620` | **Close** (human closure, R6) |
| E | payments-api | `RESOLVED` | `aa38c915-c7d3-52da-a152-3d590c370a10` | **Reopen**, audit timeline |
| F | payments-api | `PLANNING` + plan | `1c2ecf4a-6f71-512a-aa78-b355461faa73` | Safety **HOLD** → approve → execute |
| G | ledger-service | `PLANNING` + plan | `5965dff1-3035-5164-a5f8-d19f58667898` | Safety **REFUSE** (GitOps owner) → `ESCALATED` |
| H | payments-api | `VERIFYING` + FAILED verification | `396a10e4-340e-53a0-a388-27fc99d2fb87` | Close **blocked**; remediation failed |

Per scenario: `scenario_runs`, `request_observations` (fixture rows), `evidence_records`
(REQUEST, LOG, METRIC, TRACE, and CONFIG_REVISION / CONTROLLER for A/F/G), `config_revisions`,
`controller_states`, `incidents`. For D–H also: `ai_analysis_runs` (model `seed (no LLM call)`),
`attributions`, `blast_radius_assessments`, `remediation_plans/actions` (produced by the real
deterministic planner), and for D/E/H `safety_checks`, `approvals`, `action_executions`,
`verifications`, `incident_closures` (E), `outbox_events`, `audit_events`.

Action IDs are printed by the seed and are also returned by `GET /api/incidents/:id/history` (`plans`).

### What is honest about the seed
- Lifecycle states (PLANNING/VERIFYING/RESOLVED) are **demo states written for testability**, not outputs
  of scenario logic or an LLM. Seeded analyses are labelled `seed (no LLM call)`.
- TRACE evidence is derived directly from fixture request rows (no invented spans).
- Commit SHAs are deterministic hashes of the fixture `changeId` (fixtures carry none).
- SLI / burn / budget evaluations are **not** seeded: the SLO page and `/api/slo/*` compute them on demand.
- Safety decisions for F/G are computed live from seeded `config_revisions` / `controller_states`
  (the executed D/E/H history rows are labelled seed).

## 3. Test checklist (UI route · API)

Login as the ADMIN operator (`/login`). Postman: send `Authorization: Bearer <supabase access_token>`.

| # | Test | How | Expected |
|---|---|---|---|
| 1 | Queue | `/incidents` · `GET /api/incidents` | 8 seeded incidents in the states above |
| 2 | Evidence | `/evidence` · `GET /api/telemetry/runs/<runId>/evidence` | METRIC/LOG/TRACE (+CONFIG_REVISION for A/F/G) |
| 3 | R2 investigate (A) | `POST /api/incidents/<A>/investigate` `{}` | `ATTRIBUTED` if the LLM cites valid evidence; otherwise honest `NEEDS_REVIEW` (LLM HTTP 429 → deterministic fallback abstains — see §5) |
| 4 | R3 blast / severity | `POST /api/incidents/<A>/blast-radius` `{}` then `/severity` `{}` | computed from the run's stored observations |
| 5 | R4 HOLD (F) | `POST /api/remediation/evaluate-safety` `{"actionId":"<F ROLL_BACK id>"}` | `HOLD` (`recent_human_change`, `required_approval`) |
| 6 | Approve + execute (F) | `POST /api/remediation/approve` `{actionId, expectedDigest, rationale}` then `POST /api/remediation/execute` `{incidentId, actionId, idempotencyKey, expectedDigest}` | `SUCCEEDED`, incident → `VERIFYING` |
| 7 | Replay idempotency | `POST /api/remediation/replay-action` same key | `SUPPRESSED`, no second side effect |
| 8 | R4 REFUSE (G) | `evaluate-safety` for G ROLL_BACK | `REFUSE` (`gitops_ownership`) — never overridden by approval |
| 9 | Refuse on execute (G) | approve then `execute` G ROLL_BACK | `REFUSED`, incident `ESCALATED` |
| 10 | Digest binding | change one char of `expectedDigest` | `409 Conflict` |
| 11 | R6 verify (F) | `POST /api/incidents/<F>/verify` `{}` | `FAILED` — fixtures contain no post-fix recovery telemetry (honest) |
| 12 | Close (D) | `POST /api/incidents/<D>/close` `{verificationId, rationale, budgetConsumedFailures:5, budgetBasis:"ESTIMATED"}` | `RESOLVED` (within 30 min of seed) |
| 13 | Close blocked (H) | same body with H's verification id | `409` "fresh successful verification" |
| 14 | Reopen (E) | `POST /api/incidents/<E>/reopen` `{rationale}` | `ATTRIBUTING` |
| 15 | Audit | `/audit` · `GET /api/incidents/<id>/audit` | ordered timeline incl. seed events |
| 16 | RBAC | set role in DB (below) and retry approve/close | `403` for roles lacking the permission |
| 17 | SLO | `/slo` | API-driven page (replays fixtures; independent of seeded runs) |

Change an operator role for RBAC checks (run in the Supabase SQL editor; this is an explicit privileged
action you perform, the seed never does it):

```sql
update ops.operator_profiles set role = 'SERVICE_OWNER' where user_id = '<your user id>';
-- back to: 'ADMIN'
```

## 4. Time-boxed states (why `--reset` before demos)

| State | Window | Reason |
|---|---|---|
| F recent-human-change `HOLD` | ~24 min after seed | policy `recent_human_minutes = 30`; the change is ~6 min old at seed time |
| D close | 30 min after seed | closure requires a verification younger than `maxVerificationAgeMs` (30 min) |
| H / F verification | n/a | verification re-evaluates stored telemetry; fixtures have no recovery data |

G's REFUSE is **not** time-boxed (controller ownership is current state, not an event).

## 4b. On-time error detection

There are two ways an incident now appears **without a manual call**:

| Trigger | Detects automatically? |
|---------|------------------------|
| **Poll worker** (`TELEMETRY_POLL_ENABLED=true`, `TELEMETRY_MODE=live`) | **Yes.** Every cycle reads Prometheus aggregates + Loki request logs and runs the deterministic rules. See `docs/poll-worker.md` and `docs/incident-detection-flow.md`. |
| `POST /api/telemetry/replay` | Yes (`detect:false` to skip) |
| `POST /api/telemetry/collect` with `observations` | Yes, only if new observations were stored |
| `POST /api/slo/detect-anomaly` | Manual / what-if |

An incident opens only for a **user-visible edge** service with a failure signal (SLI below
objective, burn tier fired, budget exhausted) on eligible traffic. Canary-only failures (B),
mesh-local rejections (C) and off-edge services (G: ledger-service) are excluded by design.
One open incident per service per run; repeated detection reuses it.

> **Correction.** An earlier version of this guide said scenario G "does not open an incident"
> without that having been run; in fact a bug (all-excluded traffic was counted as an anomaly)
> would have opened one. That is fixed by the `incidentWorthy` gate and is now covered by
> `tests/scenarios/autonomous-detection.test.js` (G) and the live run in `docs/poll-worker.md`.

## 4c. Autonomous detection: how to test it

Automated (no external services):

```bash
npm test --workspace=backend    # includes tests/scenarios/autonomous-detection.test.js and unit suites
npm test --workspace=frontend
```

What those cover — they use controlled in-process fakes for Prometheus/Loki (data derived from the
official A–H fixtures) and are **not** live-integration tests:

| Suite | Covers |
|---|---|
| `scenarios/autonomous-detection.test.js` | A–H through the real `PollTelemetry` use case, dedupe, recurrence, SLI bucket idempotency, insufficient evidence (labels, zero traffic, stale, logs-only), source outage, checkpoints/overlap/late logs/restart, lease contention, run isolation, no double counting |
| `unit/telemetry-live-adapters.test.js` | generated PromQL/LogQL, pagination, truncation, redaction, failure propagation, injection escaping (fake HTTP client) |
| `unit/telemetry-domain-engines.test.js` | aggregate evaluation, status policy, log normalization (no fabrication), redaction, window planning, `incidentWorthy` |
| `unit/telemetry-poll-worker.test.js` | no overlap, backoff, graceful stop |
| `integration/telemetry-poll.integration.test.js` | **real PostgreSQL**: monotonic checkpoints, lease contention (10 concurrent workers), bucket upserts, bulk observation idempotency, open-incident uniqueness, orphan cleanup. Skipped without `DATABASE_URL` |
| `frontend LiveMonitoringPanel.test.js` | disabled / error / DOWN / insufficient-evidence states are shown honestly |

Run the database suite against your Supabase project:

```bash
npm run db:migrate:002 --workspace=backend          # once
cd backend && set -a && . ./.env && set +a          # export DATABASE_URL (never print it)
DATABASE_SSL=true npx vitest run tests/integration
```

Live (real Prometheus + Loki + Supabase): follow "Demo setup" in `docs/poll-worker.md`, then watch
the **Live monitoring** panel (Overview / Error Monitoring) while switching the emitter modes.
Expected: `outage` ⇒ incident within ~1–2 poll cycles; `canary`, `mesh`, ledger `internal-errors` ⇒
no incident; `single-pod` ⇒ incident with the failing pod reported; stopping Prometheus/Loki ⇒
source `DOWN`, cycles `DEGRADED`/`FAILED`, **no** application incident.

## 5. Known limits (do not claim otherwise)

- LLM investigation depends on Groq. HTTP 429 (rate limit) makes the adapter fall back to the
  deterministic fallback, which abstains → `NEEDS_REVIEW`. That is correct behaviour, not a pass.
  Retry after the limit resets, or use the seeded D–H attributions for downstream tests.
- Only the operator accounts that exist in Supabase Auth can log in. Other roles are tested by
  changing the role as above, and by the unit/scenario suites (`npm test`).
- Cluster writes are simulated (`ops.simulated_config_state`); no real Kubernetes.
- Seeded F/G need the DB-backed change adapter (`pg-config-change.adapter.js`), which reads
  `config_revisions` / `controller_states` scoped to the incident's run.

## 6. Code changes that made live DB testing possible

The seed exposed gaps that unit tests (which inject data directly) could not:

| Gap | Fix |
|---|---|
| No change-event source in fixture/DB mode → F/G could never HOLD/REFUSE over HTTP after the approval-bypass hardening | `infrastructure/change-events/pg-config-change.adapter.js` (run-scoped, wired in `container.js`); `evaluate-action-safety` passes `incidentId` |
| Cross-run leakage: investigate/collect queried changes by service+time only | `runId` added to `ChangeEventQuery`; adapter returns nothing without a run scope |
| Investigate default window was `now − 15 min`, so any older incident saw no evidence | window now opens 15 min before `incident.detectedAt` |
| Planned actions had `targetObjectId = null` → live execute failed (`SIMULATED_TARGET_INCOMPLETE`) | `propose-remediation` binds the target service's managed config object via new `ConfigObjectRepository` port (deterministic kind preference; never invented) |
| `ESCALATE` execution threw (no object to mutate) | simulated cluster records the hand-off without mutation |

Tests for these: `backend/tests/unit/testability-seed-support.test.js`.
