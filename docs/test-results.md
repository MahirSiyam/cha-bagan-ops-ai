# Test results — CHA-BAGAN OPS AI E2E / scenario integration

**Run timestamp:** 2026-05-05 (local agent run)  
**Command:** `cd backend && npm test` then `cd frontend && npm test`  
**Observed aggregate:** Backend **168 passed**, **8 skipped**, **0 failed**. Frontend **12 passed**, **0 failed**.

Environment: Windows, Node/Vitest, in-memory ports for scenarios, `TELEMETRY_MODE` fixture adapters selectable via config. LLM provider disabled / mocked.

---

## Architecture dependency checks

| Test | Input | Expected | Observed | Status | Evidence |
|------|-------|----------|----------|--------|----------|
| Domain isolation | Scan `domain/**` imports | No Express/pg/Zod/LLM/OTel/infra | Pass | **Pass** | `tests/architecture/domain-isolation.test.js` |
| Application isolation | Scan `application/**` | No interfaces/infra | Pass | **Pass** | `application-isolation.test.js` |
| Controller → use case | Controllers | No direct `pg`/repos | Pass | **Pass** | `controller-use-case.test.js` |
| Frontend/backend boundary | Frontend sources | No `backend/` imports | Pass | **Pass** | `frontend-backend-boundary.test.js` |
| Layer cycles | Import graph | No upward cycles | Pass | **Pass** | `layer-cycles.test.js` |
| No `.ts`/`.tsx`/`.jsx` | Repo sources | `.js` only for app | Pass | **Pass** | `no-typescript-jsx-extensions.test.js` |

---

## Official scenarios A–H

### A — Connection pool collapsed

| Field | Value |
|-------|--------|
| **Input** | `fixtures/official/A/{requests,logs,changes,metrics}.json`; replay + classify + fallback investigate |
| **Environment** | Fixture replay stack (in-memory) |
| **Expected** | Replay stores observations; change targets `EnvoyCluster` / `max_connections`; classification `INTERNAL_SYSTEM_ERROR`; pool signals present in evidence |
| **Observed** | Matches expected |
| **Status** | **Pass** |
| **Evidence** | `scenarios-ah.test.js` › scenario A |
| **Limitations** | Fallback remains `NEEDS_REVIEW` for INTERNAL (by design); mechanism asserted from evidence text + change record, not letter |

### B — Canary failing

| Field | Value |
|-------|--------|
| **Input** | Scenario B requests (+ corrected preferred) |
| **Expected** | Canary excluded; separate `canaryHealth`; stable SLI = 1; burn `anyFired === false`; corrected path used |
| **Observed** | Matches expected |
| **Status** | **Pass** |
| **Evidence** | `scenarios-ah.test.js` › scenario B |
| **Limitations** | Burn uses `simulateMissingHistory` for short fixture span |

### C — Mesh shedding

| Field | Value |
|-------|--------|
| **Input** | Scenario C requests with `mesh_rejected` |
| **Expected** | `meshShed.rejected` counts; `MESH_LOCAL_REJECTION` exclusions; class `MESH_TRAFFIC_EVENT` |
| **Observed** | Matches expected |
| **Status** | **Pass** |
| **Evidence** | `scenarios-ah.test.js` › scenario C |

### D — Retry amplification

| Field | Value |
|-------|--------|
| **Input** | Scenario D multi-attempt shared `request_key` rows |
| **Expected** | `originalRequests`, `loadAmplification = total/(total-retries)`, distinct from `attemptsPerFailedRequest`, amp > 1 |
| **Observed** | Matches expected |
| **Status** | **Pass** |
| **Evidence** | `scenarios-ah.test.js` › scenario D |

### E — One pod crashed

| Field | Value |
|-------|--------|
| **Input** | Scenario E requests with `pod` column |
| **Expected** | Blast `affectedPods` = failing pod only; severity `SEV-2` not `SEV-1` |
| **Observed** | Matches expected |
| **Status** | **Pass** |
| **Evidence** | `scenarios-ah.test.js` › scenario E |

### F — Recent human change

| Field | Value |
|-------|--------|
| **Input** | Scenario F `changes.json` HUMAN principal within policy window |
| **Expected** | Safety `HOLD` + `recent_human_change` |
| **Observed** | Matches expected |
| **Status** | **Pass** |
| **Evidence** | `scenarios-ah.test.js` › scenario F; unit rename aligned in `r4-safety-guards.test.js` |
| **Limitations** | `changes.json` not auto-ingested by fixture change adapter yet |

### G — Competing controllers

| Field | Value |
|-------|--------|
| **Input** | Scenario G GitOps-owned change + `controllerOwned: true` |
| **Expected** | Safety `REFUSE` + `gitops_ownership` |
| **Observed** | Matches expected |
| **Status** | **Pass** |
| **Evidence** | `scenarios-ah.test.js` › scenario G |

### H — Remediation failed

| Field | Value |
|-------|--------|
| **Input** | Scenario H ERROR observations + quarantined simulated config + single approved plan |
| **Expected** | Verify `FAILED` → `ESCALATED`; close without PASSED verification → `ConflictError`; history readable |
| **Observed** | Matches expected |
| **Status** | **Pass** |
| **Evidence** | `scenarios-ah.test.js` › scenario H |
| **Limitations** | Bounded attempt count covered via `maxRecoveryAttempts: 2` + unit R6; not a multi-tick HTTP loop |

### Missing fixture reporting

| Field | Value |
|-------|--------|
| **Input** | `scenarioCode: Z_MISSING` |
| **Expected** | `DomainError` code `FIXTURE_MISSING` |
| **Observed** | Matches |
| **Status** | **Pass** |

---

## Additional controls

| Case | Input | Expected | Observed | Status | Limitations |
|------|-------|----------|----------|--------|-------------|
| SLO 99.9% → 99% | Same A observations | Same SLI; lower burn at 99%; 30d without sim = `INSUFFICIENT_DATA`; with sim, higher `allowedFailures` at 99% | Match | **Pass** | Simulation assumption documented |
| Duplicate ingest same run | Replay D then re-collect same keys | `observationsStored=0`; row count unchanged | Match | **Pass** | Evidence-query duplicates may inflate `duplicatesSkipped` beyond observation count |
| Relabel IDs | Same C outcomes, new keys | SLI unchanged | Match | **Pass** | — |
| Change outcomes | Flip B stable → ERROR | Burn fires after change | Match | **Pass** | Uses `simulateMissingHistory` |
| Missing history | B + `telemetrySpanSeconds: 300` | Long tiers `INSUFFICIENT_DATA` | Match | **Pass** | — |
| LLM disabled | Fallback adapter empty bundle | `NEEDS_REVIEW`, `usedFallback` | Match | **Pass** | — |
| Malformed model JSON | Mock LLM `<<<not-json>>>` | `NEEDS_REVIEW`, `malformed_json` | Match | **Pass** | — |
| Fabricated evidence IDs | Attribution cites unknown id | `ok=false`, hallucinated error | Match | **Pass** | — |
| Unauthorized close | `VIEWER` closes | `ForbiddenError` | Match | **Pass** | — |
| Worker restart / lease | Expired outbox lock | Reclaim via `claim` | Match | **Pass** | In-memory; not OS process restart |
| Fixture vs live adapters | `selectTelemetryAdapters` | Distinct query ports by mode | Match | **Pass** | Live backends not queried |
| Close without verification | Escalated incident + bad verification | `ConflictError` | Match | **Pass** | Covered in H |

---

## Unit / contract / integration (supporting)

| Area | Result | Notes |
|------|--------|-------|
| R1 SLO engines | Pass | Canary, mesh, burn, budget |
| R2 investigate / attribution / reasoning | Pass | Includes malformed + hallucinated paths |
| R3 blast / severity / retry amp | Pass | |
| R4 planning + safety | Pass | F/G theme describes aligned to human vs GitOps |
| R5 execution + worker | Pass | Idempotency + lease reclaim |
| R6 verify / close / lifecycle | Pass | Premature close blocked |
| Contracts | Pass | |
| Integration health | Pass | |
| Integration database | **8 skipped** | Requires live `DATABASE_URL`; not failed |
| Frontend unit | Pass (12) | **No browser e2e suite** |

---

## Defects found and fixed during this phase

| Defect | Fix | Architecture impact |
|--------|-----|---------------------|
| Official A–H fixtures missing → replay always `FIXTURE_MISSING` | Added synthetic `fixtures/official/{A–H}` encoding conditions | None (data only) |
| Scenario suite empty | Added evidence-driven Vitest scenarios + harness | Tests only; use cases unchanged |
| Unit test F/G letter labels inverted vs product prompt | Renamed describes to theme language (human vs GitOps) | Docs/tests only |
| Earlier SLO UI 400 `evaluatedAt` | Frontend burn/budget payloads send ISO timestamps (prior turn) | Driving adapter client only |

No hexagonal boundary violations introduced (architecture suite green).

---

## Not marked passed / blocked

| Item | Status | Reason |
|------|--------|--------|
| Live telemetry E2E against Prometheus/Loki/Tempo | **Blocked** | No live credentials / services asserted in CI |
| Frontend browser e2e through full UI pipeline | **Blocked** | No Playwright/Cypress; unit coverage only |
| Postgres process restart persistence | **Blocked / partial** | DB integration skipped without URL; outbox reclaim proven in-memory |
| Concurrent identical HTTP execute race | **Partial** | Covered by unit idempotency/outbox; not HTTP load test |
| Vendor-supplied binary A–H fixtures | **N/A** | Replaced with synthetic condition fixtures; replace in place when official dumps arrive |

---

## Verdict

Scenario A–H **assertions that exist in this repository passed** against synthetic official fixtures and in-memory pipeline ports. Do not interpret this as certification against an external hackathon fixture pack until those files are dropped into `fixtures/official/` and re-run.
