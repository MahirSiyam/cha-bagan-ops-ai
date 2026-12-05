# CHA-BAGAN OPS AI

Evidence-based agentic incident investigation and **controller-safe** remediation for the AI Builders Hackathon 2026.

**Scope:** Requirements **R1–R7** and baseline scenarios **A–H**.  
**Not implemented:** **R8–R17** (architecture is extensible only — do not treat them as done).  
R7 details: `docs/r7-telemetry-collection.md`.

AI investigates and proposes. Deterministic domain engines compute SLOs, validate attribution, assess blast radius, and run safety guards. Humans approve, execute, verify, and close.

## Stack

| Layer | Technology |
|-------|------------|
| Frontend | React + Vite + Tailwind (JSX in `.js` only) |
| Backend | Node.js + Express (ES Modules) |
| Data / Auth | Supabase PostgreSQL + Supabase Auth |
| DB access | `pg` (backend only — never from the browser) |
| Validation | Zod at config + LLM ACL edges |
| Observability | OpenTelemetry SDK; Prometheus / Loki / Tempo adapters |
| LLM | Provider-independent port (Groq optional; deterministic fallback) |
| Tests | Vitest + Supertest |

## Quick start

```bash
npm install
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
# Fill SUPABASE_URL, publishable key, DATABASE_URL (pooler recommended)

cd backend && npm run db:migrate
npm run dev:backend
npm run dev:frontend
```

- Frontend: http://localhost:5173  
- Backend: http://localhost:3001  
- Health: `GET /api/health/live` · `GET /api/health/ready`

### Demo authentication

1. Create a user in Supabase Auth (or Sign up on `/login`).
2. First login auto-provisions `ops.operator_profiles` with `DEFAULT_OPERATOR_ROLE` (**SRE** by default — not ADMIN).
3. Promote to ADMIN only via DB / privileged ops when needed.
4. For Postman: Supabase `POST /auth/v1/token?grant_type=password`, then `Authorization: Bearer <access_token>` on `/api/*`.

### Seeded demo data (all R1–R6 flows testable)

```bash
cd backend
npm run db:seed              # idempotent
npm run db:seed -- --reset   # restore pristine demo state before a session / judge demo
```

Incident IDs, per-scenario purpose, and a step-by-step checklist: `docs/testing-guide.md`.

### Fixture loading & scenarios

```bash
# Official A–H fixtures live under fixtures/official/
curl -X POST http://localhost:3001/api/telemetry/replay \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"scenarioCode":"A","serviceId":"payments-api"}'
```

Scenario demonstrations and results: `docs/scenario-testing.md`, `docs/test-results.md`.

### Observability

- Set `OTEL_EXPORTER_OTLP_ENDPOINT` (default `http://127.0.0.1:4318`) or `OTEL_SDK_DISABLED=true`.
- `TELEMETRY_MODE=fixture|live` switches Prometheus/Loki/Tempo vs fixture adapters in the composition root.

### Tests

```bash
cd backend && npm test
cd backend && npm run test:architecture
cd frontend && npm test
```

Latest aggregate (post-audit fixes): backend **168 passed** / 8 skipped; frontend **12 passed**. Architecture suite **6/6**.

## Documentation map

| Doc | Contents |
|-----|----------|
| `docs/architecture.md` | Hexagonal layout, C4, patterns |
| `docs/database.md` | Schema, RLS, migrations |
| `docs/api.md` | HTTP API reference |
| `docs/requirement-traceability.md` | R1–R6 matrix |
| `docs/scenario-testing.md` | A–H testing guide |
| `docs/testing-guide.md` | Seeded Supabase data, IDs, manual test checklist |
| `docs/final-audit.md` | Independent readiness assessment |
| `docs/adr/` | Architecture Decision Records |
| `docs/test-results.md` | Recorded scenario/control results |

## Known limitations

- Remediation cluster writes are **simulated** (no live Kubernetes mutate).
- HTTP body Zod validation is incomplete (env + LLM ACL covered; remediation safety context hardened server-side).
- Live Prometheus/Loki/Tempo require reachable URLs; CI uses fixtures.
- No Playwright/Cypress frontend e2e.
- Saga compensation, Event Sourcing, and CQRS projections are **stubs / future** — not completed product features.
- R8–R17 are **out of scope** (R7 is documented in `docs/r7-telemetry-collection.md`).

## License

Hackathon project — see repository policy.
