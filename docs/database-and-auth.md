# Database and authentication

## Migration contract

Canonical schema: `supabase/migrations/001_initial_schema.sql`  
(renamed from `cha_bagan_ops_r1_r6.sql`; content unchanged — migration 001).

- Private schema: `ops`
- RLS enabled on all `ops` tables
- `anon` / `authenticated` / `public`: **no** privileges on `ops`
- Trusted API role group: `ops_backend` (NOLOGIN) with SELECT/INSERT/UPDATE (no DELETE)
- Immutable tables (trigger-blocked UPDATE/DELETE): evidence, observations, approvals, verifications, audit, closures, remediation actions, config revisions
- Open-incident uniqueness: one non-`RESOLVED` incident per `(run_id, fingerprint)`
- Observation uniqueness: `(run_id, observation_key)`

No corrective migration was required for this phase.

## Setup

1. Create a Supabase project.
2. Run `001_initial_schema.sql` in the SQL editor (once).
3. Provision a restricted login (not the owner):

```sql
create role ops_api login inherit password '<secret>';
grant ops_backend to ops_api;
```

4. Backend `.env`:

```env
DATABASE_URL=postgresql://ops_api:<secret>@db.<project>.supabase.co:5432/postgres
DATABASE_SSL=true
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_PUBLISHABLE_KEY=<publishable-or-anon-key>
READINESS_REQUIRE_DATABASE=true
```

5. Frontend `.env`:

```env
VITE_API_BASE_URL=http://127.0.0.1:3001
VITE_SUPABASE_URL=https://<project>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable-or-anon-key>
```

6. Create Auth users in Supabase Auth, then insert matching `ops.operator_profiles` rows (`user_id`, `role`, `active=true`). Roles are **never** taken from JWT custom claims for authorization.

## Role permissions

| Permission | SRE | PLATFORM_ENGINEER | SERVICE_OWNER | ENGINEERING_MANAGER | ADMIN |
|------------|-----|-------------------|---------------|---------------------|-------|
| READ_DIRECTORY | ✓ | ✓ | ✓ | ✓ | ✓ |
| REVIEW_ATTRIBUTION | ✓ | | ✓ | ✓ | ✓ |
| APPROVE_PLAN | | | ✓ | ✓ | ✓ |
| EXECUTE_REMEDIATION | ✓ | ✓ | | | ✓ |
| CLOSE_INCIDENT | ✓ | | | ✓ | ✓ |
| MANAGE_OPERATORS | | | | | ✓ |

AI proposes; deterministic backend + humans authorize/execute.

## API (authenticated)

Bearer token required (Supabase access token):

- `GET /api/directory/services`
- `GET /api/directory/slo-configs?serviceId=`
- `GET /api/directory/me`

All operational data access is via Express use cases + `pg` (not browser → PostgREST on `ops`).

## Integration tests

```bash
# unit/architecture always
npm run test --workspace=backend

# DB suites run only when DATABASE_URL is set
DATABASE_URL=... DATABASE_SSL=true npm run test --workspace=backend
```
