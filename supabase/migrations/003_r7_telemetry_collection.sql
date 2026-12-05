-- 003_r7_telemetry_collection.sql
-- R7: Advanced OpenTelemetry collection health, quality events, and gaps.
-- Additive / idempotent. Does not drop or rewrite R1–R6 tables.
begin;

create table if not exists ops.telemetry_sources (
  id text primary key,
  kind text not null check (kind in ('COLLECTOR','PROMETHEUS','LOKI','TEMPO')),
  display_name text not null,
  endpoint text,
  created_at timestamptz not null default now()
);

insert into ops.telemetry_sources (id, kind, display_name, endpoint) values
  ('collector', 'COLLECTOR', 'OpenTelemetry Collector', null),
  ('prometheus', 'PROMETHEUS', 'Prometheus', null),
  ('loki', 'LOKI', 'Loki', null),
  ('tempo', 'TEMPO', 'Tempo', null)
on conflict (id) do nothing;

create table if not exists ops.telemetry_collection_runs (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references ops.scenario_runs(id),
  started_at timestamptz not null,
  finished_at timestamptz,
  platform_state text not null check (platform_state in ('NORMAL','DEGRADED','RECOVERING')),
  collector_status text not null check (collector_status in ('HEALTHY','DEGRADED','UNAVAILABLE','RECOVERING')),
  prometheus_status text not null check (prometheus_status in ('HEALTHY','DEGRADED','UNAVAILABLE','RECOVERING')),
  loki_status text not null check (loki_status in ('HEALTHY','DEGRADED','UNAVAILABLE','RECOVERING')),
  tempo_status text not null check (tempo_status in ('HEALTHY','DEGRADED','UNAVAILABLE','RECOVERING')),
  reasons jsonb not null default '[]'::jsonb,
  duplicates_suppressed integer not null default 0 check (duplicates_suppressed >= 0),
  rejected_observations integer not null default 0 check (rejected_observations >= 0),
  notes text,
  check (finished_at is null or finished_at >= started_at)
);
create index if not exists telemetry_collection_runs_started
  on ops.telemetry_collection_runs (started_at desc);

create table if not exists ops.telemetry_health_snapshots (
  id uuid primary key default gen_random_uuid(),
  captured_at timestamptz not null default now(),
  platform_state text not null check (platform_state in ('NORMAL','DEGRADED','RECOVERING')),
  sources jsonb not null default '[]'::jsonb,
  freshness jsonb not null default '{}'::jsonb,
  lag_ms integer check (lag_ms is null or lag_ms >= 0),
  attribution_allowed boolean not null default true,
  recovering_since timestamptz,
  details jsonb not null default '{}'::jsonb
);
create index if not exists telemetry_health_snapshots_captured
  on ops.telemetry_health_snapshots (captured_at desc);

create table if not exists ops.telemetry_quality_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references ops.scenario_runs(id),
  occurred_at timestamptz not null default now(),
  code text not null,
  severity text not null check (severity in ('INFO','WARN','ERROR')),
  service_id text,
  message text not null,
  details jsonb not null default '{}'::jsonb
);
create index if not exists telemetry_quality_events_occurred
  on ops.telemetry_quality_events (occurred_at desc);
create index if not exists telemetry_quality_events_code
  on ops.telemetry_quality_events (code, occurred_at desc);

create table if not exists ops.telemetry_ingestion_checkpoints (
  run_id uuid not null references ops.scenario_runs(id),
  source text not null check (source in ('PROMETHEUS','LOKI','TEMPO','COLLECTOR')),
  service_id text not null default '*',
  watermark timestamptz not null,
  first_sample_at timestamptz,
  last_success_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (run_id, source, service_id)
);

create table if not exists ops.telemetry_gaps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references ops.scenario_runs(id),
  source text not null check (source in ('PROMETHEUS','LOKI','TEMPO','COLLECTOR')),
  service_id text,
  gap_start timestamptz not null,
  gap_end timestamptz not null,
  reason text not null,
  permanent boolean not null default true,
  created_at timestamptz not null default now(),
  check (gap_end >= gap_start)
);
create index if not exists telemetry_gaps_by_run on ops.telemetry_gaps (run_id, gap_start desc);
create index if not exists telemetry_gaps_by_source on ops.telemetry_gaps (source, gap_start desc);

-- Browser roles: no grants (same posture as 001/002). Service role / backend uses DATABASE_URL.
alter table ops.telemetry_sources enable row level security;
alter table ops.telemetry_collection_runs enable row level security;
alter table ops.telemetry_health_snapshots enable row level security;
alter table ops.telemetry_quality_events enable row level security;
alter table ops.telemetry_ingestion_checkpoints enable row level security;
alter table ops.telemetry_gaps enable row level security;

commit;
