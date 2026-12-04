# Architecture overview

CHA-BAGAN OPS AI is a modular monolith with hexagonal boundaries.

| Path | Role |
|------|------|
| `backend/src/domain` | Pure domain model |
| `backend/src/application` | Use cases + port contracts |
| `backend/src/interfaces` | Driving adapters (HTTP, workers) |
| `backend/src/infrastructure` | Driven adapters |
| `backend/src/bootstrap` | Composition root (`container.js`) |
| `frontend` | React + Vite UI (no backend imports) |

Current capabilities: shell, health, DI, architecture enforcement, `ops` PostgreSQL
repositories + UnitOfWork, Supabase Auth, authenticated directory reads, telemetry
adapters (Prometheus/Loki/Tempo + fixtures), evidence normalization/ACL, fixture replay.

R1 deterministic SLO engines are implemented (see `docs/r1-slo-evaluation.md`).
R2–R6 attribution / remediation / LLM diagnosis remain deferred. See `docs/telemetry-and-evidence.md`.
