# Architecture

CHA-BAGAN OPS AI is a **hexagonal modular monolith**. Domain engines are pure; adapters implement ports; `bootstrap/container.js` is the composition root.

## C4 — Context

```mermaid
C4Context
title CHA-BAGAN OPS AI — System Context

Person(operator, "Ops Operator", "SRE / Service Owner / Admin")
System(ops, "CHA-BAGAN OPS AI", "Investigate incidents, evaluate SLOs, propose and gate remediation")
System_Ext(supabase, "Supabase", "Auth JWT + PostgreSQL")
System_Ext(llm, "LLM Provider", "Optional Groq / compatible chat API")
System_Ext(obs, "Observability stack", "Prometheus, Loki, Tempo, OTLP collector")
System_Ext(gitops, "Git / Deploy / Mesh", "Change events & controllers (adapters)")

Rel(operator, ops, "HTTPS dashboard + APIs")
Rel(ops, supabase, "Validate JWT; ops.* via pg")
Rel(ops, llm, "Investigate proposals (optional)")
Rel(ops, obs, "Query metrics/logs/traces; export OTel")
Rel(ops, gitops, "Read change/controller signals")
```

## C4 — Containers

```mermaid
C4Container
title CHA-BAGAN OPS AI — Containers

Person(operator, "Operator")
System_Boundary(boundary, "CHA-BAGAN OPS AI") {
  Container(web, "Web Dashboard", "React + Vite", "Auth UI, incident command, SLO, remediation")
  Container(api, "Ops API", "Node Express ESM", "Use cases behind HTTP adapters")
  Container(worker, "Remediation Worker", "Node process", "Outbox claim / lease / execute")
  ContainerDb(db, "Postgres (ops schema)", "Supabase PG", "Incidents, evidence, SLO, outbox, audit")
}
System_Ext(auth, "Supabase Auth")
System_Ext(llm, "LLM")
System_Ext(tel, "Telemetry backends")

Rel(operator, web, "Browser")
Rel(web, api, "REST + Bearer JWT")
Rel(web, auth, "signIn / signUp")
Rel(api, auth, "getUser(token)")
Rel(api, db, "pg parameterized SQL")
Rel(worker, db, "outbox SKIP LOCKED")
Rel(api, llm, "optional investigate")
Rel(api, tel, "fixture or live adapters")
```

## Layer map

```text
frontend/                     # React — Auth only to Supabase; data via Express
backend/src/
  domain/                     # Engines, policies, entities, events, errors
  application/                # Use cases, ports (in/out), services
  interfaces/                 # HTTP routes/controllers, workers (driving)
  infrastructure/             # pg, telemetry, LLM, resilience, audit (driven)
  bootstrap/container.js      # Composition root ONLY
  config/                     # Zod env
```

## Hexagonal rules (enforced)

| Rule | Enforcement |
|------|-------------|
| Domain has no Express/`pg`/Zod/LLM/OTel | `tests/architecture/domain-isolation.test.js` |
| Application has no adapters | `application-isolation.test.js` |
| Controllers do not use `pg` | `controller-use-case.test.js` |
| Frontend does not import backend | `frontend-backend-boundary.test.js` |
| No layer cycles | `layer-cycles.test.js` |
| Application sources are `.js` only | `no-typescript-jsx-extensions.test.js` |

## Design patterns (actual)

| Pattern | Status | Where |
|---------|--------|-------|
| Ports & Adapters | **Used** | `application/ports/**`, `infrastructure/**`, `interfaces/**` |
| Pipes & Filters | **Partial** | Independent investigation stages + `run-incident-pipeline.js` (no dedicated `pipelines/` modules) |
| Strategy + Specification | **Used** | `exclusion-strategies.js`, `exclusion-specifications.js` |
| Chain of Responsibility | **Used** | `safety-guards/safety-chain.js` |
| State | **Used** | `incident-lifecycle.js` + transition service + SQL triggers |
| Command | **Used** | `remediation-command.js` + execute use case |
| Transactional Outbox | **Used** | `outbox-repository` + worker claim/lease |
| Domain Events / Observer | **Partial** | Event factories + audit append; no event bus |
| Anti-Corruption Layer | **Used** | Telemetry normalizer, attribution Zod schemas, DB mappers |
| Circuit Breaker | **Used** | `resilience/circuit-breaker.js` |
| Retry Budget | **Used** | `resilience/retry-budget.js` |
| Bulkhead | **Used** | `resilience/bulkhead.js` (HTTP client concurrency) |
| Saga | **Stub** | Compensation fields + outbox compensation events; not auto-orchestrated |
| Event Sourcing | **Not implemented** | Audit/outbox ≠ ES |
| CQRS | **Not implemented** | No projection ports |

## Trust boundary

- Browser: Supabase Auth only; **no** `DATABASE_URL` / service role.
- Express: validates JWT, resolves `operator_profiles`, authorizes privileged use cases.
- LLM: propose/investigate only; never writes incident status; Zod + semantic validation gate ATTRIBUTED.

## Related

- ADRs: `docs/adr/`
- Audit: `docs/final-audit.md`
- Traceability: `docs/requirement-traceability.md`
