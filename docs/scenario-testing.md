# Scenario testing (A–H)

## Purpose

End-to-end validation of CHA-BAGAN OPS AI for baseline scenarios **A–H** and additional SRE controls. Assertions bind to **fixture evidence fields and engine outputs**, never to scenario letter branches.

## Environment

| Item | Value |
|------|--------|
| Runtime | Node ≥ 20, Vitest 2.x |
| Backend suite | `cd backend && npm test` |
| Frontend suite | `cd frontend && npm test` (unit only; no Playwright/Cypress e2e) |
| Fixtures root | `fixtures/official/{A–H}/` |
| Telemetry mode under test | `fixture` (live adapters selected via config only) |
| LLM under test | Disabled / stubbed (`createFallbackReasoning`, mocked `fetchImpl`) |
| Database | In-memory repositories for scenario suite; PG integration optional |

## Pipeline under test

```text
Fixture replay → Collection (deduped) → SLI / burn / budget
  → Classification / fallback attribution
  → Blast radius → Severity
  → Safety chain (HOLD / REFUSE / ALLOW)
  → Verify recovery → Human close (blocked without PASSED verification)
  → Outbox lease reclaim (worker restart)
```

HTTP composition root exposes the same stages via `/api/telemetry`, `/api/slo`, `/api/incidents`, `/api/remediation`. Scenario suite exercises domain + application use cases with in-memory ports for determinism.

## Official fixture themes

| Code | Theme | Primary evidence |
|------|-------|------------------|
| A | Connection pool collapsed | Errors + logs (`connection pool` / `maxConnections`) + `changes.json` object/field |
| B | Canary failing | Mixed `is_canary` rows; corrected requests preferred |
| C | Mesh shedding | `mesh_rejected` + rate-limit logs |
| D | Retry amplification | Shared `request_key`, rising `attempt_number` |
| E | One pod crashed | `pod` column; failures on one pod only |
| F | Recent human change | `changes.json` with `principalType: HUMAN` |
| G | Competing controllers | `controllerOwned` / GitOps owner on change + safety context |
| H | Remediation failed | Persistent ERROR requests + failed verify → escalate |

See `fixtures/README.md` for compact JSON layout.

## Test locations

| Suite | Path |
|-------|------|
| A–H scenarios | `backend/tests/scenarios/scenarios-ah.test.js` |
| Additional controls | `backend/tests/scenarios/additional-controls.test.js` |
| Harness | `backend/tests/scenarios/helpers/scenario-harness.js` |
| Architecture | `backend/tests/architecture/*.test.js` |
| R1–R6 unit | `backend/tests/unit/r*.test.js` |
| Contracts | `backend/tests/contracts/ports.contract.test.js` |
| Integration | `backend/tests/integration/*.test.js` |

## How to run

```bash
cd backend && npm test
cd backend && npm run test:architecture
cd backend && npm run test:contracts
cd backend && npm run test:integration
cd frontend && npm test
```

Replay a fixture against a running API (auth required):

```http
POST /api/telemetry/replay
{ "scenarioCode": "A", "serviceId": "payments-api" }
```

## Assertion rules

1. Load fixture / observations; assert on computed fields (`canaryHealth`, `meshShed`, amplification, safety `decision`, verify `result`).
2. Do **not** write `if (scenarioCode === 'A') expect(...)`.
3. Missing fixtures must surface `FIXTURE_MISSING` — never invent rows or outcomes.
4. Do not mark a scenario passed unless its Vitest assertions succeeded.

## Known gaps / blockers

| Gap | Status |
|-----|--------|
| Hackathon-supplied binary fixtures / PDF Section 17 dump | Not in repo; synthetic official fixtures encode conditions |
| Live Prometheus / Loki / Tempo | Adapter selection covered; live query I/O not asserted without credentials |
| Frontend browser e2e | Not present |
| Process-level app restart with Postgres persistence | Outbox lease reclaim covered in-memory; full PG restart requires `DATABASE_URL` |
| Concurrent identical action HTTP race | Covered at outbox/idempotency unit level (`r5-execution`) |
| `changes.json` wired into fixture `changeEvent` adapter | Loaded manually in scenario F/G tests; not yet queried by collect |

## Related docs

- `docs/test-results.md` — recorded results for this run
- `docs/final-audit.md` — independent architecture/security readiness assessment
- `docs/requirement-traceability.md` — R1–R6 matrix
- `docs/telemetry-and-evidence.md` — replay API
- `docs/r1-slo-evaluation.md` — SLI / burn arithmetic

**Reminder:** Passing A–H against synthetic fixtures does **not** certify R7–R17 or the complete external hackathon fixture pack.
