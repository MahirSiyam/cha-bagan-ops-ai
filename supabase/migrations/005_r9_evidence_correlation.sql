-- R9 — Evidence correlation, query provenance, investigation bundles.
-- Additive only; reuses ops.evidence_records / incident_evidence / telemetry_gaps / audit_events.

begin;

create table if not exists ops.evidence_investigations (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references ops.incidents(id),
  run_id uuid not null references ops.scenario_runs(id),
  service_id text not null references ops.services(id),
  routes jsonb not null default '[]'::jsonb,
  merchant_id text,
  window_start timestamptz not null,
  window_end timestamptz not null,
  anomaly_type text,
  slo_evaluation_id uuid,
  dependency_graph jsonb not null default '{"edges":[]}'::jsonb,
  telemetry_availability jsonb not null default '{}'::jsonb,
  query_budget jsonb not null default '{}'::jsonb,
  status text not null default 'OPEN'
    check (status in ('OPEN','QUERYING','CORRELATING','COMPLETED','FAILED','BUDGET_EXHAUSTED')),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (window_end >= window_start),
  check (jsonb_typeof(routes) = 'array'),
  check (jsonb_typeof(dependency_graph) = 'object'),
  check (jsonb_typeof(telemetry_availability) = 'object'),
  check (jsonb_typeof(query_budget) = 'object'),
  unique (incident_id, version)
);

create index if not exists evidence_investigations_incident
  on ops.evidence_investigations (incident_id, version desc);

create table if not exists ops.evidence_queries (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references ops.evidence_investigations(id) on delete cascade,
  incident_id uuid not null references ops.incidents(id),
  signal_type text not null check (signal_type in ('METRIC','LOG','TRACE','CHANGE','HEALTH')),
  adapter_name text not null,
  data_source text not null,
  query_expression text not null,
  window_start timestamptz not null,
  window_end timestamptz not null,
  executed_at timestamptz not null default now(),
  result_count integer not null default 0 check (result_count >= 0),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  status text not null check (status in ('SUCCEEDED','FAILED','TIMEOUT','SKIPPED','BUDGET_DENIED','UNSUPPORTED')),
  error_details text,
  ui_link text,
  evidence_ids text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  check (window_end >= window_start),
  check (jsonb_typeof(metadata) = 'object')
);

create index if not exists evidence_queries_investigation
  on ops.evidence_queries (investigation_id, executed_at desc);
create index if not exists evidence_queries_incident
  on ops.evidence_queries (incident_id, executed_at desc);

create table if not exists ops.evidence_correlations (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references ops.evidence_investigations(id) on delete cascade,
  incident_id uuid not null references ops.incidents(id),
  relationship_type text not null,
  source_node_id text not null,
  target_node_id text not null,
  correlation_method text not null,
  supporting_evidence_ids text[] not null default '{}',
  validation_status text not null
    check (validation_status in ('VERIFIED','CANDIDATE','REJECTED','MISSING')),
  causal_claim boolean not null default false,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (jsonb_typeof(details) = 'object'),
  unique (investigation_id, relationship_type, source_node_id, target_node_id, correlation_method)
);

create index if not exists evidence_correlations_investigation
  on ops.evidence_correlations (investigation_id);

create table if not exists ops.evidence_correlation_gaps (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references ops.evidence_investigations(id) on delete cascade,
  incident_id uuid not null references ops.incidents(id),
  gap_type text not null,
  affected_evidence_ids text[] not null default '{}',
  expected_relationship text,
  attempted_query_id uuid references ops.evidence_queries(id),
  reason text not null,
  window_start timestamptz,
  window_end timestamptz,
  attribution_impact text not null default 'NON_BLOCKING'
    check (attribution_impact in ('BLOCKING','DEGRADING','NON_BLOCKING','INFORMATIONAL')),
  review_status text not null default 'OPEN'
    check (review_status in ('OPEN','ACKNOWLEDGED','RESOLVED','WAIVED')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (jsonb_typeof(details) = 'object')
);

create index if not exists evidence_gaps_investigation
  on ops.evidence_correlation_gaps (investigation_id, gap_type);

create table if not exists ops.evidence_bundles (
  id uuid primary key default gen_random_uuid(),
  investigation_id uuid not null references ops.evidence_investigations(id) on delete cascade,
  incident_id uuid not null references ops.incidents(id),
  version integer not null check (version > 0),
  status text not null check (status in ('COMPLETE','PARTIAL','INSUFFICIENT','CONFLICTING')),
  scope jsonb not null,
  evidence jsonb not null,
  verified_relationships jsonb not null default '[]'::jsonb,
  candidate_associations jsonb not null default '[]'::jsonb,
  evidence_gaps jsonb not null default '[]'::jsonb,
  query_references jsonb not null default '[]'::jsonb,
  completeness jsonb not null,
  query_budget jsonb not null,
  graph jsonb not null default '{"nodes":[],"edges":[]}'::jsonb,
  created_at timestamptz not null default now(),
  unique (investigation_id, version),
  check (jsonb_typeof(scope) = 'object'),
  check (jsonb_typeof(evidence) = 'object'),
  check (jsonb_typeof(completeness) = 'object'),
  check (jsonb_typeof(query_budget) = 'object'),
  check (jsonb_typeof(graph) = 'object')
);

create index if not exists evidence_bundles_incident
  on ops.evidence_bundles (incident_id, version desc);

create table if not exists ops.evidence_bundle_items (
  bundle_id uuid not null references ops.evidence_bundles(id) on delete cascade,
  evidence_id uuid not null,
  run_id uuid not null,
  role text not null default 'INCLUDED',
  primary key (bundle_id, evidence_id),
  foreign key (run_id, evidence_id) references ops.evidence_records (run_id, id)
);

-- Link incident ↔ evidence when correlating (reuse existing junction).
-- No schema change required for incident_evidence.

commit;
