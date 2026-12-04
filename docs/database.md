# Database & Auth

## Source of truth

- Migration: `supabase/migrations/001_initial_schema.sql`
- Apply: `cd backend && npm run db:migrate` (uses `DATABASE_URL` via `pg`)
- Backend access: `pg` pool only (`backend/src/infrastructure/database/`)
- Frontend: **never** connects to Postgres

## Schema

All operational tables live in schema **`ops`**.

Major groups:

| Group | Tables (representative) |
|-------|-------------------------|
| Directory | `services`, `routes`, `service_dependencies`, `operator_profiles` |
| Telemetry | `request_observations`, `evidence_records`, `scenario_runs`, `ingestion_issues` |
| SLO | `slo_configs`, `burn_tiers`, `sli_evaluations`, `burn_evaluations`, `error_budget_snapshots` |
| Incidents | `incidents`, `incident_evidence`, `error_events`, `ai_analysis_runs`, `attributions`, … |
| Blast / severity | `blast_radius_assessments` |
| Remediation | `remediation_plans`, `remediation_actions`, `safety_policies`, `safety_checks`, `approvals` |
| Execution | `action_executions`, `action_replays`, `outbox_events`, `simulated_config_state` |
| Recovery | `verifications`, `incident_closures`, `audit_events` |

Lifecycle transitions are guarded in SQL (`guard_incident_transition`, `guard_closure_insert`) aligned with `domain/policies/incident-lifecycle.js`.

## RLS & privileges

- RLS enabled on `ops.*` tables.
- `anon` / `authenticated` roles **revoked** from operational tables.
- Backend role (e.g. `ops_api` / service connection) is the intended writer.
- Operators authenticate via Supabase Auth; authorization is **application RBAC** on `ops.operator_profiles.role`, not browser RLS writes.

## Environment

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` | Postgres connection (prefer pooler URI) |
| `DATABASE_SSL` | `true` for Supabase |
| `SUPABASE_URL` | Auth + project |
| `SUPABASE_PUBLISHABLE_KEY` | Backend JWT validation + frontend Auth |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional; **never** ship to Vite |
| `AUTO_PROVISION_OPERATORS` | Create profile on first login |
| `DEFAULT_OPERATOR_ROLE` | Default `SRE` (not ADMIN) |

## Operator roles

`SRE` · `PLATFORM_ENGINEER` · `SERVICE_OWNER` · `ENGINEERING_MANAGER` · `ADMIN`  

Permissions: `domain/policies/role-permissions.js` (`CLOSE_INCIDENT`, `EXECUTE_REMEDIATION`, `APPROVE_PLAN`, …).

## Migrations

1. Ensure `DATABASE_URL` points at the target project.
2. `npm run db:migrate` from `backend/`.
3. Confirm readiness: `GET /api/health/ready` reports ops schema present.

### Migration 002 — autonomous telemetry (additive, idempotent)

`npm run db:migrate:002` (from `backend/`) applies `supabase/migrations/002_autonomous_telemetry.sql`
(`create … if not exists`, `add column if not exists`; nothing is dropped or rewritten, so it is
safe to re-run). It adds `telemetry_poll_checkpoints`, `telemetry_poll_executions`,
`telemetry_source_health`, `worker_leases`, `incident_detections`, the nullable `bucket_key`
columns with partial unique indexes on the SLI / burn / error-budget tables, and read indexes.
Row-level security is enabled and browser roles have no grants. Details and the retention policy
(no automatic deletion): `docs/telemetry-architecture.md`.
