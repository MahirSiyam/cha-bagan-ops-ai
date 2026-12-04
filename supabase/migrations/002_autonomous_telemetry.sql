-- 002_autonomous_telemetry.sql
-- Autonomous telemetry-driven incident detection.
--
-- Additive and idempotent: no existing table is altered destructively, no data is
-- deleted or rewritten. Safe to run more than once.
--
-- Adds:
--   * telemetry_poll_checkpoints  - persistent per run/service/source watermark
--   * telemetry_poll_executions   - one row per poll cycle (status, counts, errors)
--   * telemetry_source_health     - Prometheus / Loki connectivity state
--   * worker_leases               - cross-instance mutual exclusion per run/service
--   * incident_detections         - every detection that confirmed/updated an incident
--   * bucket_key on SLI / burn / budget rows -> idempotent (upsert) bucketed persistence
begin;

-- ---------------------------------------------------------------------------
-- Poll checkpoints: telemetry up to `watermark` has been processed for this source.
-- ---------------------------------------------------------------------------
create table if not exists ops.telemetry_poll_checkpoints (
  run_id uuid not null references ops.scenario_runs(id),
  service_id text not null references ops.services(id),
  source text not null check (source in ('PROMETHEUS','LOKI')),
  watermark timestamptz not null,
  first_sample_at timestamptz,          -- first time this source returned data (real coverage start)
  last_success_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (run_id, service_id, source)
);

-- ---------------------------------------------------------------------------
-- Poll execution history.
-- ---------------------------------------------------------------------------
create table if not exists ops.telemetry_poll_executions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references ops.scenario_runs(id),
  service_id text not null references ops.services(id),
  worker_id text not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  window_start timestamptz,
  window_end timestamptz,
  status text not null check (status in (
    'RUNNING','SUCCEEDED','DEGRADED','INSUFFICIENT_EVIDENCE','FAILED','SKIPPED_LOCKED','SKIPPED_NO_SLO','SKIPPED_FIXTURE_MODE'
  )),
  metric_series integer not null default 0 check (metric_series >= 0),
  log_entries integer not null default 0 check (log_entries >= 0),
  observations_stored integer not null default 0 check (observations_stored >= 0),
  observations_duplicate integer not null default 0 check (observations_duplicate >= 0),
  observations_insufficient integer not null default 0 check (observations_insufficient >= 0),
  detection jsonb not null default '{}'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  error text,
  check (finished_at is null or finished_at >= started_at)
);
create index if not exists poll_exec_by_run on ops.telemetry_poll_executions (run_id, started_at desc);
create index if not exists poll_exec_by_service on ops.telemetry_poll_executions (run_id, service_id, started_at desc);

-- ---------------------------------------------------------------------------
-- Source health (one row per upstream telemetry source).
-- ---------------------------------------------------------------------------
create table if not exists ops.telemetry_source_health (
  source text primary key check (source in ('PROMETHEUS','LOKI')),
  status text not null check (status in ('UP','DEGRADED','DOWN','UNKNOWN')),
  last_checked_at timestamptz not null,
  last_success_at timestamptz,
  last_error text,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  latency_ms integer check (latency_ms is null or latency_ms >= 0)
);

-- ---------------------------------------------------------------------------
-- Worker leases: at most one live holder per lease key (expired leases are takeable).
-- ---------------------------------------------------------------------------
create table if not exists ops.worker_leases (
  lease_key text primary key,
  holder text not null,
  acquired_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- ---------------------------------------------------------------------------
-- Detections attached to an incident. Append-style; one row per (incident, bucket),
-- re-detections inside the same bucket update in place (idempotent).
-- ---------------------------------------------------------------------------
create table if not exists ops.incident_detections (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  incident_id uuid not null,
  bucket_key text not null,
  detected_at timestamptz not null,
  signals jsonb not null default '[]'::jsonb,
  sli_evaluation_id uuid,
  evidence_ids uuid[] not null default '{}',
  source_refs jsonb not null default '{}'::jsonb,   -- Prometheus query / Loki query / windows
  created_at timestamptz not null default now(),
  unique (incident_id, bucket_key),
  foreign key (run_id, incident_id) references ops.incidents(run_id, id)
);
create index if not exists incident_detections_latest on ops.incident_detections (incident_id, detected_at desc);

-- ---------------------------------------------------------------------------
-- Bucketed, idempotent SLI / burn / budget persistence.
-- bucket_key is NULL for manual/legacy evaluations (unchanged behaviour); automatic
-- detection fills it so repeated polls of the same bucket upsert instead of inserting.
-- ---------------------------------------------------------------------------
alter table ops.sli_evaluations add column if not exists bucket_key text;
alter table ops.burn_evaluations add column if not exists bucket_key text;
alter table ops.error_budget_snapshots add column if not exists bucket_key text;

create unique index if not exists sli_bucket_unique
  on ops.sli_evaluations (run_id, slo_config_id, source, bucket_key) where bucket_key is not null;
create unique index if not exists burn_bucket_unique
  on ops.burn_evaluations (run_id, slo_config_id, tier, bucket_key) where bucket_key is not null;
create unique index if not exists budget_bucket_unique
  on ops.error_budget_snapshots (run_id, slo_config_id, bucket_key) where bucket_key is not null;

-- Pagination / retention support.
create index if not exists sli_by_window_end on ops.sli_evaluations (run_id, window_end desc, id);

-- Service-scoped incident lookup for recurrence / dedupe.
create index if not exists incidents_by_fingerprint on ops.incidents (run_id, fingerprint, detected_at desc);

-- ---------------------------------------------------------------------------
-- Same trust boundary as migration 001: no browser access; backend-only.
-- ---------------------------------------------------------------------------
alter table ops.telemetry_poll_checkpoints enable row level security;
alter table ops.telemetry_poll_executions enable row level security;
alter table ops.telemetry_source_health enable row level security;
alter table ops.worker_leases enable row level security;
alter table ops.incident_detections enable row level security;

revoke all on ops.telemetry_poll_checkpoints, ops.telemetry_poll_executions, ops.telemetry_source_health,
  ops.worker_leases, ops.incident_detections from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'ops_backend') then
    grant select, insert, update on ops.telemetry_poll_checkpoints, ops.telemetry_poll_executions,
      ops.telemetry_source_health, ops.incident_detections to ops_backend;
    -- Leases must be released: the lease table is the one place the backend may delete.
    grant select, insert, update, delete on ops.worker_leases to ops_backend;
  end if;
end $$;

commit;
