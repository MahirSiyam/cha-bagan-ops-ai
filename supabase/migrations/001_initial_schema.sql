-- CHA-BAGAN OPS AI | R1-R6 | Supabase PostgreSQL | migration 001
-- Run once in a NEW Supabase project via SQL Editor or migration runner.
-- All ops tables are backend-only. Supabase Auth users are provisioned separately.
-- Application transactions, authorization, semantic checks and telemetry adapters
-- are required in addition to this schema. No real cluster writes are implemented.
begin;
create schema ops;
revoke all on schema ops from public, anon, authenticated;

create type ops.incident_status as enum ('DETECTED','ATTRIBUTING','ATTRIBUTED','NEEDS_REVIEW','PLANNING','AWAITING_APPROVAL','EXECUTING','VERIFYING','RESOLVED','ESCALATED');
create type ops.severity as enum ('SEV-1','SEV-2','SEV-3','UNATTRIBUTED');
create type ops.error_category as enum ('USER_ERROR','INTERNAL_SYSTEM_ERROR','MESH_TRAFFIC_EVENT','UNKNOWN');
create type ops.evidence_kind as enum ('METRIC','LOG','TRACE','CONFIG_REVISION','AUDIT','DEPLOYMENT','CONTROLLER','REQUEST','HEALTH');
create type ops.ladder_level as enum ('RETRY_BACKOFF','REFRESH','CIRCUIT_BREAK','FALL_BACK','ROLL_BACK','QUARANTINE','ESCALATE');
create type ops.idempotency_class as enum ('IDEMPOTENT','NON_IDEMPOTENT','IRREVERSIBLE');
create type ops.safety_decision as enum ('ALLOW','REQUIRE_APPROVAL','REFUSE');
create type ops.execution_status as enum ('PENDING','RUNNING','SUCCEEDED','FAILED','REFUSED','COMPENSATED');

create table ops.teams (
  id text primary key, name text not null
);
create table ops.operator_profiles (
  user_id uuid primary key references auth.users(id) on delete restrict,
  display_name text not null,
  role text not null check (role in ('SRE','PLATFORM_ENGINEER','SERVICE_OWNER','ENGINEERING_MANAGER','ADMIN')),
  team_id text references ops.teams(id), active boolean not null default true,
  created_at timestamptz not null default now()
);
create table ops.services (
  id text primary key, name text not null, team_id text not null references ops.teams(id),
  on_edge_path boolean not null, description text, active boolean not null default true
);
create table ops.service_dependencies (
  caller_id text references ops.services(id), callee_id text references ops.services(id),
  on_edge_path boolean not null, primary key (caller_id,callee_id), check (caller_id <> callee_id)
);
create table ops.routes (
  id uuid primary key default gen_random_uuid(), service_id text not null references ops.services(id),
  path text not null, on_edge_path boolean not null, journey text, unique(service_id,path)
);
create table ops.scenario_runs (
  id uuid primary key default gen_random_uuid(), scenario_code text,
  source text not null check(source in ('FIXTURE','LIVE')),
  fixture_version text, fixture_digest text, simulated_now timestamptz,
  started_at timestamptz not null default now(), ended_at timestamptz,
  status text not null default 'RUNNING' check(status in ('RUNNING','COMPLETED','FAILED')),
  assumptions jsonb not null default '{}'::jsonb,
  check(ended_at is null or ended_at >= started_at)
);
create table ops.slo_configs (
  id uuid primary key default gen_random_uuid(), service_id text not null references ops.services(id),
  version integer not null check(version > 0), objective numeric(9,8) not null check(objective > 0 and objective < 1),
  window_days integer not null default 30 check(window_days > 0),
  exclusion_rules jsonb not null default '["ACTIVE_CANARY","MESH_LOCAL_REJECTION","DUPLICATE_RETRY","OFF_EDGE_PATH"]'::jsonb,
  active boolean not null default true, created_at timestamptz not null default now(),
  created_by uuid references ops.operator_profiles(user_id), unique(service_id,version),
  check(jsonb_typeof(exclusion_rules)='array')
);
create unique index slo_one_active on ops.slo_configs(service_id) where active;
create table ops.burn_tiers (
  slo_config_id uuid references ops.slo_configs(id), tier smallint check(tier between 1 and 4),
  long_seconds integer not null check(long_seconds > 0), short_seconds integer not null check(short_seconds > 0),
  threshold numeric not null check(threshold > 0), primary key(slo_config_id,tier), check(long_seconds > short_seconds)
);
create table ops.request_observations (
  id uuid primary key default gen_random_uuid(), run_id uuid not null references ops.scenario_runs(id),
  observation_key text not null, request_key text, observed_at timestamptz not null,
  service_id text not null references ops.services(id), route text not null,
  outcome text not null check(outcome in ('SUCCESS','ERROR','REJECTED','CANCELLED','UNKNOWN')),
  status_code integer check(status_code between 100 and 599), attempt_number integer not null check(attempt_number >= 1),
  is_canary boolean not null default false, mesh_rejected boolean not null default false,
  on_edge_path boolean not null, latency_ms numeric check(latency_ms >= 0), trace_id text,
  raw jsonb not null default '{}'::jsonb, unique(run_id,observation_key), unique(run_id,id)
);
create index requests_run_service_time on ops.request_observations(run_id,service_id,observed_at);
create index requests_identity on ops.request_observations(run_id,request_key,attempt_number) where request_key is not null;
-- Evidence catalog: source identity + query locator + immutable snapshot/hash supplied by adapter.
-- METRIC payload: name, labels, value, unit; LOG: message, response_flags, reporter;
-- TRACE: trace/span/parent IDs, kind, attributes. Other kinds preserve native source records.
create table ops.evidence_records (
  id uuid primary key default gen_random_uuid(), run_id uuid not null references ops.scenario_runs(id),
  kind ops.evidence_kind not null, source text not null, source_key text not null,
  service_id text references ops.services(id), observed_at timestamptz not null,
  window_start timestamptz, window_end timestamptz, trace_id text, span_id text, request_key text,
  query_locator jsonb not null default '{}'::jsonb, payload jsonb not null,
  content_digest text, created_at timestamptz not null default now(),
  unique(run_id,kind,source,source_key), unique(run_id,id),
  check(window_end is null or (window_start is not null and window_end >= window_start)),
  check(jsonb_typeof(payload)='object'), check(jsonb_typeof(query_locator)='object')
);
create index evidence_lookup on ops.evidence_records(run_id,kind,service_id,observed_at);
create index evidence_trace on ops.evidence_records(run_id,trace_id) where trace_id is not null;
create index evidence_request on ops.evidence_records(run_id,request_key) where request_key is not null;
-- Unresolved identifiers are retained without substituting a known service.
create table ops.ingestion_issues (
  id uuid primary key default gen_random_uuid(), run_id uuid not null references ops.scenario_runs(id),
  source text not null, raw_record jsonb not null, reason text not null,
  status text not null default 'NEEDS_REVIEW' check(status in ('NEEDS_REVIEW','REVIEWED')),
  created_at timestamptz not null default now()
);
create table ops.config_objects (
  id uuid primary key default gen_random_uuid(), kind text not null, name text not null,
  namespace text not null default 'default', service_id text references ops.services(id),
  repository text not null, path text not null, unique(kind,namespace,name)
);
create table ops.config_revisions (
  id uuid primary key default gen_random_uuid(), run_id uuid not null references ops.scenario_runs(id),
  object_id uuid not null references ops.config_objects(id), evidence_id uuid not null,
  field_path text not null, previous_value jsonb, current_value jsonb not null,
  commit_sha text not null, author text not null, principal_type text not null check(principal_type in ('HUMAN','BOT','SERVICE_ACCOUNT','UNKNOWN')),
  merger text, committed_at timestamptz not null, merged_at timestamptz, synced_at timestamptz,
  message text not null, is_emergency boolean not null default false, emergency_record_id text,
  unique(run_id,object_id,field_path,commit_sha), unique(run_id,id),
  foreign key(run_id,evidence_id) references ops.evidence_records(run_id,id)
);
create index revisions_by_object_time on ops.config_revisions(run_id,object_id,committed_at desc);
create table ops.controller_states (
  id uuid primary key default gen_random_uuid(), run_id uuid not null references ops.scenario_runs(id),
  object_id uuid not null references ops.config_objects(id), controller text not null,
  self_heal boolean not null, observed_at timestamptz not null,
  evidence_id uuid not null, sync_allowed boolean, unique(run_id,object_id,controller,observed_at),
  foreign key(run_id,evidence_id) references ops.evidence_records(run_id,id)
);
create table ops.simulated_config_state (
  run_id uuid references ops.scenario_runs(id), object_id uuid references ops.config_objects(id),
  field_path text not null, value jsonb not null, version bigint not null default 1 check(version > 0),
  updated_at timestamptz not null default now(), primary key(run_id,object_id,field_path)
);
create table ops.sli_evaluations (
  id uuid primary key default gen_random_uuid(), run_id uuid not null references ops.scenario_runs(id),
  slo_config_id uuid not null references ops.slo_configs(id), window_start timestamptz not null, window_end timestamptz not null,
  source text not null check(source in ('REQUESTS','METRICS')), coverage text not null check(coverage in ('COMPLETE','PARTIAL','NO_DATA','SIMULATED')),
  observed_count bigint not null check(observed_count >= 0), eligible_count bigint not null check(eligible_count >= 0),
  success_count bigint not null check(success_count >= 0), failure_count bigint not null check(failure_count >= 0),
  raw_error_rate numeric check(raw_error_rate between 0 and 1), sli numeric check(sli between 0 and 1),
  burn_rate numeric check(burn_rate >= 0), exclusions jsonb not null default '{}'::jsonb,
  counterfactuals jsonb not null default '{}'::jsonb, assumptions jsonb not null default '{}'::jsonb,
  evaluated_at timestamptz not null default now(), unique(run_id,id),
  check(window_end > window_start), check(eligible_count <= observed_count),
  check(success_count + failure_count = eligible_count),
  check(eligible_count > 0 or (sli is null and burn_rate is null))
);
create index sli_history on ops.sli_evaluations(run_id,slo_config_id,window_end desc);
create table ops.burn_evaluations (
  id uuid primary key default gen_random_uuid(), run_id uuid not null references ops.scenario_runs(id),
  slo_config_id uuid not null, tier smallint not null, evaluated_at timestamptz not null,
  long_evaluation_id uuid, short_evaluation_id uuid,
  decision text not null check(decision in ('FIRED','NOT_FIRED','INSUFFICIENT_DATA')),
  reason text not null, foreign key(slo_config_id,tier) references ops.burn_tiers(slo_config_id,tier),
  foreign key(run_id,long_evaluation_id) references ops.sli_evaluations(run_id,id),
  foreign key(run_id,short_evaluation_id) references ops.sli_evaluations(run_id,id),
  check(decision <> 'FIRED' or (long_evaluation_id is not null and short_evaluation_id is not null))
);
create table ops.error_budget_snapshots (
  id uuid primary key default gen_random_uuid(), run_id uuid not null references ops.scenario_runs(id),
  slo_config_id uuid not null references ops.slo_configs(id), window_start timestamptz not null, window_end timestamptz not null,
  basis text not null check(basis in ('MEASURED','ESTIMATED','INSUFFICIENT_DATA')),
  eligible_requests bigint check(eligible_requests >= 0), allowed_failures numeric check(allowed_failures >= 0),
  consumed_failures bigint check(consumed_failures >= 0), remaining_failures numeric generated always as (allowed_failures-consumed_failures) stored,
  assumptions jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
  check(window_end > window_start)
);
create table ops.incidents (
  id uuid primary key default gen_random_uuid(), run_id uuid not null references ops.scenario_runs(id),
  service_id text not null references ops.services(id), summary text not null, fingerprint text not null,
  category ops.error_category not null default 'UNKNOWN', severity ops.severity not null default 'UNATTRIBUTED',
  severity_reason text not null default 'Pending impact evaluation', status ops.incident_status not null default 'DETECTED',
  decision_status text not null default 'PENDING' check(decision_status in ('PENDING','CONFIRMED','CORRECTED','REJECTED')),
  recurrence_of uuid references ops.incidents(id), detected_at timestamptz not null, updated_at timestamptz not null default now(),
  status_entered_at timestamptz not null default now(),
  version bigint not null default 1 check(version > 0), unique(run_id,id)
);
create unique index one_open_incident_fingerprint on ops.incidents(run_id,fingerprint) where status <> 'RESOLVED';
create index incident_queue on ops.incidents(run_id,status,severity,detected_at desc);
-- Classified request/error records can exist independently of an incident.
create table ops.error_events (
  id uuid primary key default gen_random_uuid(), run_id uuid not null references ops.scenario_runs(id),
  observation_id uuid references ops.request_observations(id), evidence_id uuid not null,
  incident_id uuid, service_id text not null references ops.services(id),
  event_key text not null, category ops.error_category not null default 'UNKNOWN',
  summary text not null, explanation text, classification_status text not null default 'PENDING'
    check(classification_status in ('PENDING','CLASSIFIED','NEEDS_REVIEW')),
  observed_at timestamptz not null, classified_at timestamptz,
  unique(run_id,event_key), foreign key(run_id,observation_id) references ops.request_observations(run_id,id),
  foreign key(run_id,evidence_id) references ops.evidence_records(run_id,id),
  foreign key(run_id,incident_id) references ops.incidents(run_id,id)
);
create index errors_by_category on ops.error_events(run_id,category,observed_at desc);
create table ops.incident_evidence (
  run_id uuid not null, incident_id uuid not null, evidence_id uuid not null, linked_at timestamptz not null default now(),
  primary key(incident_id,evidence_id), foreign key(run_id,incident_id) references ops.incidents(run_id,id),
  foreign key(run_id,evidence_id) references ops.evidence_records(run_id,id)
);
create table ops.ai_analysis_runs (
  id uuid primary key default gen_random_uuid(), incident_id uuid not null references ops.incidents(id),
  model text not null, input_digest text not null, input_evidence_ids uuid[] not null default '{}',
  status text not null check(status in ('PENDING','RUNNING','SUCCEEDED','FAILED','REJECTED','NEEDS_REVIEW')),
  raw_output text, validated_output jsonb, validation_errors jsonb, error_message text,
  started_at timestamptz not null default now(), completed_at timestamptz,
  duration_ms bigint check(duration_ms >= 0), input_tokens bigint check(input_tokens >= 0), output_tokens bigint check(output_tokens >= 0)
);
create table ops.attributions (
  id uuid primary key default gen_random_uuid(), run_id uuid not null, incident_id uuid not null,
  analysis_id uuid references ops.ai_analysis_runs(id), revision_id uuid,
  cause_type text not null check(cause_type in ('CONFIGURATION','POD','DEPENDENCY','CANARY','TRAFFIC_CONTROL','UNKNOWN')),
  status text not null check(status in ('PROPOSED','CONFIRMED','DECLINED','SUPERSEDED')),
  causal_service_id text references ops.services(id), causal_component text,
  explanation text not null, ruled_out jsonb not null default '[]'::jsonb, missing_evidence jsonb not null default '[]'::jsonb,
  reviewer_id uuid references ops.operator_profiles(user_id), reviewed_at timestamptz, review_note text,
  created_at timestamptz not null default now(), unique(run_id,id),
  foreign key(run_id,incident_id) references ops.incidents(run_id,id), foreign key(run_id,revision_id) references ops.config_revisions(run_id,id),
  check(status not in ('PROPOSED','CONFIRMED') or cause_type <> 'CONFIGURATION' or revision_id is not null),
  check(status <> 'CONFIRMED' or (reviewer_id is not null and reviewed_at is not null))
);
create table ops.attribution_evidence (
  run_id uuid not null, attribution_id uuid not null, evidence_id uuid not null,
  relation text not null check(relation in ('SUPPORTS','CONTRADICTS','RULES_OUT','CONTEXT')),
  explanation text not null, primary key(attribution_id,evidence_id,relation),
  foreign key(run_id,attribution_id) references ops.attributions(run_id,id), foreign key(run_id,evidence_id) references ops.evidence_records(run_id,id)
);
create table ops.blast_radius_assessments (
  id uuid primary key default gen_random_uuid(), incident_id uuid not null references ops.incidents(id),
  internal_error_rate numeric check(internal_error_rate between 0 and 1), user_error_rate numeric check(user_error_rate between 0 and 1),
  user_failed_requests bigint check(user_failed_requests >= 0), total_attempts bigint check(total_attempts >= 0),
  retry_attempts bigint check(retry_attempts >= 0), failed_attempts bigint check(failed_attempts >= 0),
  attempts_per_failed_request numeric check(attempts_per_failed_request >= 0), load_amplification numeric check(load_amplification >= 1),
  affected_services jsonb not null default '[]'::jsonb, affected_routes jsonb not null default '[]'::jsonb,
  affected_pods jsonb not null default '[]'::jsonb, affected_journeys jsonb not null default '[]'::jsonb,
  counter_evidence jsonb not null default '[]'::jsonb, reason text not null, created_at timestamptz not null default now(),
  check(retry_attempts <= total_attempts), check(failed_attempts <= total_attempts)
);
create table ops.safety_policies (
  id uuid primary key default gen_random_uuid(), version integer not null unique check(version > 0),
  recent_human_minutes integer not null default 30 check(recent_human_minutes >= 0), emergency_pattern text not null default '^EMERGENCY-',
  max_attempts integer not null default 2 check(max_attempts > 0), rules jsonb not null default '{}'::jsonb,
  active boolean not null default true, created_at timestamptz not null default now()
);
create unique index one_active_safety_policy on ops.safety_policies(active) where active;
create table ops.remediation_plans (
  id uuid primary key default gen_random_uuid(), incident_id uuid not null references ops.incidents(id),
  version integer not null check(version > 0), status text not null default 'PROPOSED' check(status in ('PROPOSED','APPROVED','REJECTED','SUPERSEDED','COMPLETED','ESCALATED')),
  summary text not null, created_at timestamptz not null default now(), unique(incident_id,version), unique(incident_id,id)
);
create table ops.remediation_actions (
  id uuid primary key default gen_random_uuid(), incident_id uuid not null, plan_id uuid not null,
  position integer not null check(position > 0), ladder ops.ladder_level not null,
  target_object_id uuid references ops.config_objects(id), target text not null, arguments jsonb not null,
  action_digest text not null, idempotency ops.idempotency_class not null, reversible boolean not null,
  blast_radius jsonb not null, preconditions jsonb not null default '{}'::jsonb, compensation jsonb,
  expected_outcome text not null, created_at timestamptz not null default now(),
  unique(plan_id,position), unique(incident_id,id), unique(id,action_digest),
  foreign key(incident_id,plan_id) references ops.remediation_plans(incident_id,id)
);
create table ops.safety_checks (
  id uuid primary key default gen_random_uuid(), action_id uuid not null references ops.remediation_actions(id),
  policy_id uuid not null references ops.safety_policies(id), decision ops.safety_decision not null,
  guards jsonb not null, reason text not null, checked_at timestamptz not null default now(), unique(action_id,id)
);
create table ops.approvals (
  id uuid primary key default gen_random_uuid(), action_id uuid not null, action_digest text not null,
  decision text not null check(decision in ('APPROVED','REJECTED','REVOKED')),
  reviewer_id uuid not null references ops.operator_profiles(user_id), rationale text not null,
  decided_at timestamptz not null default now(), expires_at timestamptz,
  foreign key(action_id,action_digest) references ops.remediation_actions(id,action_digest),
  check(expires_at is null or expires_at > decided_at), unique(action_id,id)
);
create index approvals_latest on ops.approvals(action_id,decided_at desc);
create table ops.action_executions (
  id uuid primary key default gen_random_uuid(), incident_id uuid not null, action_id uuid not null,
  idempotency_key text not null, action_digest text not null, status ops.execution_status not null default 'PENDING',
  actor_id uuid references ops.operator_profiles(user_id), actor_label text not null,
  safety_check_id uuid not null references ops.safety_checks(id), approval_id uuid references ops.approvals(id),
  before_state jsonb, after_state jsonb, outcome jsonb, started_at timestamptz, completed_at timestamptz,
  created_at timestamptz not null default now(), unique(incident_id,idempotency_key),
  foreign key(incident_id,action_id) references ops.remediation_actions(incident_id,id),
  foreign key(action_id,action_digest) references ops.remediation_actions(id,action_digest),
  foreign key(action_id,safety_check_id) references ops.safety_checks(action_id,id),
  foreign key(action_id,approval_id) references ops.approvals(action_id,id), unique(incident_id,id)
);
-- One execution record per action version; use a new action for an intentional new attempt.
create unique index one_execution_per_action on ops.action_executions(action_id) where status <> 'REFUSED';
create table ops.action_replays (
  id uuid primary key default gen_random_uuid(), execution_id uuid not null references ops.action_executions(id),
  submitted_key text not null, actor_label text not null, received_at timestamptz not null default now(),
  outcome text not null check(outcome in ('SUPPRESSED','KEY_CONFLICT'))
);
create table ops.verifications (
  id uuid primary key default gen_random_uuid(), run_id uuid not null, incident_id uuid not null,
  execution_id uuid references ops.action_executions(id), evaluation_id uuid,
  cause_removed boolean, symptom_resolved boolean not null, result text not null check(result in ('PASSED','FAILED','INSUFFICIENT_DATA')),
  reason text not null, evidence jsonb not null default '[]'::jsonb, verified_at timestamptz not null default clock_timestamp(),
  unique(incident_id,id), foreign key(run_id,incident_id) references ops.incidents(run_id,id),
  foreign key(run_id,evaluation_id) references ops.sli_evaluations(run_id,id),
  foreign key(incident_id,execution_id) references ops.action_executions(incident_id,id),
  check(result <> 'PASSED' or symptom_resolved)
);
create table ops.incident_closures (
  id uuid primary key default gen_random_uuid(), incident_id uuid not null, verification_id uuid not null,
  closed_by uuid not null references ops.operator_profiles(user_id), rationale text not null,
  budget_consumed_failures bigint not null check(budget_consumed_failures >= 0),
  budget_consumed_percent numeric check(budget_consumed_percent >= 0), budget_basis text not null check(budget_basis in ('MEASURED','ESTIMATED','NOT_APPLICABLE')),
  closed_at timestamptz not null default clock_timestamp(), unique(verification_id), foreign key(incident_id,verification_id) references ops.verifications(incident_id,id)
);
create table ops.audit_events (
  id bigint generated always as identity primary key, incident_id uuid references ops.incidents(id),
  event_type text not null, actor_id uuid references ops.operator_profiles(user_id), actor_label text not null,
  entity_type text not null, entity_id text not null, note text not null, before_state jsonb, after_state jsonb,
  occurred_at timestamptz not null default now()
);
create index audit_incident_timeline on ops.audit_events(incident_id,id);
create table ops.outbox_events (
  id uuid primary key default gen_random_uuid(), event_type text not null, aggregate_id uuid not null,
  dedupe_key text not null unique, payload jsonb not null,
  status text not null default 'PENDING' check(status in ('PENDING','PROCESSING','DONE','FAILED')),
  attempts integer not null default 0 check(attempts >= 0), available_at timestamptz not null default now(),
  locked_until timestamptz, created_at timestamptz not null default now(), processed_at timestamptz
);
create index outbox_ready on ops.outbox_events(available_at) where status in ('PENDING','PROCESSING');

-- Database-level lifecycle guard. Business-specific authorization and evidence validity
-- still must be checked in the backend transaction, before the status update.
create function ops.guard_incident_transition() returns trigger language plpgsql as $$
begin
  if new.status = old.status then
    new.status_entered_at := old.status_entered_at; new.updated_at := clock_timestamp(); new.version := old.version + 1; return new;
  end if;
  if not (case old.status
    when 'DETECTED' then new.status in ('ATTRIBUTING')
    when 'ATTRIBUTING' then new.status in ('ATTRIBUTED','NEEDS_REVIEW')
    when 'ATTRIBUTED' then new.status in ('PLANNING','NEEDS_REVIEW')
    when 'NEEDS_REVIEW' then new.status in ('ATTRIBUTING')
    when 'PLANNING' then new.status in ('AWAITING_APPROVAL','EXECUTING','ESCALATED','NEEDS_REVIEW')
    when 'AWAITING_APPROVAL' then new.status in ('EXECUTING','NEEDS_REVIEW','ESCALATED')
    when 'EXECUTING' then new.status in ('VERIFYING','ESCALATED')
    when 'VERIFYING' then new.status in ('RESOLVED','PLANNING','ESCALATED')
    when 'ESCALATED' then new.status in ('PLANNING')
    when 'RESOLVED' then new.status in ('ATTRIBUTING')
    else false end) then
    raise exception 'Invalid incident transition: % -> %',old.status,new.status;
  end if;
  if new.status = 'RESOLVED' and not exists (
    select 1 from ops.incident_closures c join ops.verifications v on v.id=c.verification_id
    where c.incident_id=old.id and v.incident_id=old.id and v.result='PASSED' and v.symptom_resolved
      and v.verified_at >= old.status_entered_at and c.closed_at >= v.verified_at
      and not exists (select 1 from ops.verifications later where later.incident_id=old.id and later.verified_at > v.verified_at)
  ) then raise exception 'A fresh passed verification and human closure are required'; end if;
  new.updated_at := clock_timestamp(); new.status_entered_at := new.updated_at; new.version := old.version + 1;
  return new;
end; $$;
create trigger incident_transition before update on ops.incidents for each row execute function ops.guard_incident_transition();
create function ops.require_detected_insert() returns trigger language plpgsql as $$
begin
  if new.status <> 'DETECTED' then raise exception 'New incidents must start DETECTED'; end if;
  return new;
end; $$;
create trigger incident_initial_status before insert on ops.incidents for each row execute function ops.require_detected_insert();
create function ops.guard_closure_insert() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from ops.incidents i join ops.verifications v on v.incident_id=i.id
    join ops.operator_profiles p on p.user_id=new.closed_by
    where i.id=new.incident_id and i.status='VERIFYING' and v.id=new.verification_id and v.result='PASSED'
      and v.symptom_resolved and v.verified_at >= i.status_entered_at and new.closed_at >= v.verified_at and p.active
      and not exists (select 1 from ops.verifications later where later.incident_id=i.id and later.verified_at > v.verified_at)) then
    raise exception 'Closure requires VERIFYING, a fresh passed verification and an active operator';
  end if;
  return new;
end; $$;
create trigger closure_guard before insert on ops.incident_closures for each row execute function ops.guard_closure_insert();
create function ops.prevent_history_mutation() returns trigger language plpgsql as $$
begin raise exception 'Append-only record: %',tg_table_name; end; $$;
create trigger audit_immutable before update or delete on ops.audit_events for each row execute function ops.prevent_history_mutation();
create trigger evidence_immutable before update or delete on ops.evidence_records for each row execute function ops.prevent_history_mutation();
create trigger observations_immutable before update or delete on ops.request_observations for each row execute function ops.prevent_history_mutation();
create trigger revision_immutable before update or delete on ops.config_revisions for each row execute function ops.prevent_history_mutation();
create trigger closure_immutable before update or delete on ops.incident_closures for each row execute function ops.prevent_history_mutation();
create trigger approval_immutable before update or delete on ops.approvals for each row execute function ops.prevent_history_mutation();
create trigger verification_immutable before update or delete on ops.verifications for each row execute function ops.prevent_history_mutation();
create trigger action_immutable before update or delete on ops.remediation_actions for each row execute function ops.prevent_history_mutation();

-- Baseline directory and default policies, not fabricated incidents or telemetry.
insert into ops.teams(id,name) values ('TEAM-PAYMENTS','Payments'),('TEAM-LEDGER','Ledger'),('TEAM-SETTLEMENT','Settlement'),('TEAM-RISK','Risk'),('TEAM-PLATFORM','Platform');
insert into ops.services(id,name,team_id,on_edge_path) values
 ('gateway-edge','Edge gateway','TEAM-PLATFORM',true),('payments-api','Payments API','TEAM-PAYMENTS',true),
 ('ledger-service','Ledger core','TEAM-LEDGER',true),('kyc-service','Identity and KYC','TEAM-RISK',true),
 ('fx-rates-service','FX rates','TEAM-PLATFORM',true),('fx-rates-cache','FX rates cache','TEAM-PLATFORM',false),
 ('settlement-service','Settlement','TEAM-SETTLEMENT',false),('notification-service','Notifications','TEAM-PLATFORM',false);
insert into ops.service_dependencies values ('gateway-edge','payments-api',true),('payments-api','ledger-service',true),('payments-api','kyc-service',true),('payments-api','fx-rates-service',true);
insert into ops.config_objects(kind,name,service_id,repository,path) values
 ('DestinationRule','ledger-service','ledger-service','infra/mesh','destinationrules/ledger-service.yaml'),
 ('DestinationRule','ledger-service-canary','ledger-service','infra/mesh','destinationrules/ledger-service-canary.yaml'),
 ('DestinationRule','fx-rates-service','fx-rates-service','infra/mesh','destinationrules/fx-rates-service.yaml'),
 ('DestinationRule','fx-rates-cache','fx-rates-cache','infra/mesh','destinationrules/fx-rates-cache.yaml'),
 ('VirtualService','payments-to-ledger','payments-api','infra/mesh','virtualservices/payments-to-ledger.yaml'),
 ('Service','ledger-service','ledger-service','infra/services','services/ledger-service.yaml'),
 ('Deployment','payments-api','payments-api','infra/services','deployments/payments-api.yaml'),
 ('Rollout','payments-api','payments-api','infra/services','rollouts/payments-api.yaml');
insert into ops.slo_configs(service_id,version,objective) select id,1,0.999 from ops.services where on_edge_path;
insert into ops.burn_tiers(slo_config_id,tier,long_seconds,short_seconds,threshold)
select s.id,t.tier,t.long_s,t.short_s,t.threshold from ops.slo_configs s cross join
(values (1,3600,300,14.4),(2,21600,1800,6.0),(3,86400,7200,3.0),(4,259200,21600,1.0)) t(tier,long_s,short_s,threshold);
insert into ops.safety_policies(version) values(1);

-- Explicitly deny browser access. No client-side policies: all operational access is
-- through Express after Supabase JWT validation and role checks. Use a trusted server
-- connection; provision a least-privilege login separately, with no DDL privileges.
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname='ops' loop
    execute format('alter table ops.%I enable row level security',t.tablename);
  end loop;
end $$;
revoke all on all tables in schema ops from public, anon, authenticated;
revoke all on all sequences in schema ops from public, anon, authenticated;
revoke all on all functions in schema ops from public, anon, authenticated;
-- Restricted group role for the trusted Express database connection. No login or
-- password is created here. Provision a separate LOGIN role with membership in
-- ops_backend (and INHERIT) as an administrator; use its server-only connection URL.
-- Example, separately: CREATE ROLE your_api_login LOGIN INHERIT PASSWORD '<secret>';
-- GRANT ops_backend TO your_api_login; (replace placeholder with a securely stored secret)
-- Do not use an owner connection for the running application.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='ops_backend') then
    create role ops_backend nologin;
  end if;
end $$;
grant usage on schema ops to ops_backend;
grant select, insert, update on all tables in schema ops to ops_backend;
grant usage, select on all sequences in schema ops to ops_backend;
grant execute on all functions in schema ops to ops_backend;
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname='ops' loop
    execute format('create policy trusted_backend on ops.%I for all to ops_backend using (true) with check (true)',t.tablename);
  end loop;
end $$;
-- No DELETE/TRUNCATE grants. RLS is a trust boundary between browser and backend,
-- not an end-user authorization policy: the API must enforce roles per request.
-- No application user credentials or service keys are seeded in this migration.
commit;
