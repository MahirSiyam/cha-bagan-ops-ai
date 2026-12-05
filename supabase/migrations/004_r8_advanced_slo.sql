-- R8 — Advanced SLO evaluation: merchants, counter samples, timeslices, alerts, config extensions.
-- Additive only; does not remove evidence or audit history.

begin;

-- Synthetic merchants (normalized IDs only)
create table if not exists ops.merchants (
  id text primary key check (id ~ '^M-[0-9]+$'),
  display_name text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into ops.merchants (id, display_name) values
  ('M-1001', 'Synthetic merchant 1001'),
  ('M-1007', 'Synthetic merchant 1007'),
  ('M-2044', 'Synthetic merchant 2044')
on conflict (id) do nothing;

-- Versioned SLO config extensions (nullable columns keep R1 rows valid)
alter table ops.slo_configs
  add column if not exists name text,
  add column if not exists route text,
  add column if not exists merchant_id text references ops.merchants(id),
  add column if not exists sli_type text not null default 'AVAILABILITY'
    check (sli_type in ('AVAILABILITY','LATENCY')),
  add column if not exists budgeting_strategy text not null default 'OCCURRENCES'
    check (budgeting_strategy in ('OCCURRENCES','TIMESLICES')),
  add column if not exists slice_duration_seconds integer not null default 60
    check (slice_duration_seconds > 0),
  add column if not exists slice_condition numeric
    check (slice_condition is null or (slice_condition > 0 and slice_condition < 1)),
  add column if not exists latency_threshold_ms numeric
    check (latency_threshold_ms is null or latency_threshold_ms > 0),
  add column if not exists latency_objective numeric
    check (latency_objective is null or (latency_objective > 0 and latency_objective < 1)),
  add column if not exists min_eligible_requests integer not null default 20
    check (min_eligible_requests >= 0),
  add column if not exists min_coverage_percent numeric not null default 80
    check (min_coverage_percent >= 0 and min_coverage_percent <= 100),
  add column if not exists freshness_ms integer not null default 120000
    check (freshness_ms > 0),
  add column if not exists no_data_policy jsonb not null default '{"recoveryRequiresFreshValid":true}'::jsonb;

create table if not exists ops.slo_config_versions (
  id uuid primary key default gen_random_uuid(),
  slo_config_id uuid not null references ops.slo_configs(id),
  version integer not null check (version > 0),
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  created_by uuid references ops.operator_profiles(user_id),
  unique (slo_config_id, version),
  check (jsonb_typeof(snapshot) = 'object')
);

-- One-minute counter samples (normalized series)
create table if not exists ops.metric_counter_samples (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references ops.scenario_runs(id),
  series_key text not null,
  service_id text not null references ops.services(id),
  route text,
  merchant_id text references ops.merchants(id),
  status text,
  outcome text,
  traffic_class text check (traffic_class is null or traffic_class in ('CANARY','STABLE')),
  mesh_rejected boolean not null default false,
  attempt_number integer check (attempt_number is null or attempt_number >= 1),
  instance_id text,
  observed_at timestamptz not null,
  value numeric not null check (value >= 0),
  labels jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (run_id, series_key, observed_at),
  check (jsonb_typeof(labels) = 'object')
);
create index if not exists metric_counters_by_service_time
  on ops.metric_counter_samples (service_id, observed_at desc);
create index if not exists metric_counters_by_merchant_time
  on ops.metric_counter_samples (merchant_id, observed_at desc)
  where merchant_id is not null;
create index if not exists metric_counters_by_series_time
  on ops.metric_counter_samples (series_key, observed_at);

-- Extend SLI evaluations for R8 metadata
alter table ops.sli_evaluations
  add column if not exists sli_type text not null default 'AVAILABILITY'
    check (sli_type in ('AVAILABILITY','LATENCY')),
  add column if not exists merchant_id text references ops.merchants(id),
  add column if not exists route text,
  add column if not exists budgeting_strategy text not null default 'OCCURRENCES'
    check (budgeting_strategy in ('OCCURRENCES','TIMESLICES')),
  add column if not exists coverage_percent numeric
    check (coverage_percent is null or (coverage_percent >= 0 and coverage_percent <= 100)),
  add column if not exists expected_sample_count integer check (expected_sample_count is null or expected_sample_count >= 0),
  add column if not exists received_sample_count integer check (received_sample_count is null or received_sample_count >= 0),
  add column if not exists counter_reset_count integer not null default 0 check (counter_reset_count >= 0),
  add column if not exists evaluation_status text not null default 'VALID'
    check (evaluation_status in ('VALID','PARTIAL','NO_DATA','LOW_TRAFFIC','INVALID_DATA','BREACHED','HEALTHY')),
  add column if not exists config_version integer,
  add column if not exists result_classification text not null default 'OBSERVED'
    check (result_classification in ('OBSERVED','ESTIMATED','INSUFFICIENT_DATA'));

-- Allow R8 burn decision for low-traffic hold
alter table ops.burn_evaluations drop constraint if exists burn_evaluations_decision_check;
alter table ops.burn_evaluations
  add constraint burn_evaluations_decision_check
  check (decision in ('FIRED','NOT_FIRED','INSUFFICIENT_DATA','HELD_LOW_TRAFFIC'));

create table if not exists ops.slo_timeslice_evaluations (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references ops.scenario_runs(id),
  slo_config_id uuid not null references ops.slo_configs(id),
  sli_evaluation_id uuid,
  slice_start timestamptz not null,
  slice_end timestamptz not null,
  observed boolean not null default false,
  missing_telemetry boolean not null default false,
  low_traffic boolean not null default false,
  meets_condition boolean not null default false,
  eligible_count bigint not null default 0 check (eligible_count >= 0),
  sli numeric check (sli is null or (sli >= 0 and sli <= 1)),
  created_at timestamptz not null default now(),
  check (slice_end > slice_start)
);
create index if not exists slo_timeslices_by_config
  on ops.slo_timeslice_evaluations (slo_config_id, slice_start desc);

create table if not exists ops.slo_alerts (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references ops.scenario_runs(id),
  slo_config_id uuid references ops.slo_configs(id),
  alert_type text not null
    check (alert_type in ('NO_DATA','BURN','LATENCY','MERCHANT','LOW_TRAFFIC')),
  scope_key text not null,
  status text not null default 'FIRING'
    check (status in ('FIRING','CLEARED')),
  service_id text references ops.services(id),
  merchant_id text references ops.merchants(id),
  reason text not null,
  first_fired_at timestamptz not null default now(),
  last_evaluated_at timestamptz not null default now(),
  cleared_at timestamptz,
  previous_valid_evaluation_id uuid
);
create unique index if not exists slo_alerts_one_firing
  on ops.slo_alerts (coalesce(slo_config_id::text, ''), alert_type, scope_key)
  where status = 'FIRING';

create table if not exists ops.slo_alert_events (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references ops.slo_alerts(id),
  event_type text not null check (event_type in ('FIRED','CLEARED','HELD','UPDATED')),
  reason text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (jsonb_typeof(payload) = 'object')
);
create index if not exists slo_alert_events_by_alert
  on ops.slo_alert_events (alert_id, created_at desc);

-- Optional merchant label on request observations (synthetic IDs only)
alter table ops.request_observations
  add column if not exists merchant_id text references ops.merchants(id);
create index if not exists requests_by_merchant_time
  on ops.request_observations (run_id, merchant_id, observed_at)
  where merchant_id is not null;

alter table ops.merchants enable row level security;
alter table ops.slo_config_versions enable row level security;
alter table ops.metric_counter_samples enable row level security;
alter table ops.slo_timeslice_evaluations enable row level security;
alter table ops.slo_alerts enable row level security;
alter table ops.slo_alert_events enable row level security;

commit;
