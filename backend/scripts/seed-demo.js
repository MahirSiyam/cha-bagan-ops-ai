/**
 * Seed deterministic DEMO data into Supabase Postgres so every R1–R6 page/API can
 * be exercised without hand-building state.
 *
 * Usage (from backend/):
 *   npm run db:seed                # first run (idempotent: skips if batch exists)
 *   npm run db:seed -- --reset     # RECOMMENDED between test sessions: deletes ONLY
 *                                  # seed-tagged runs (+ anything testing created on them),
 *                                  # then re-seeds fresh with new timestamps
 *   npm run db:seed -- --force     # add a second batch without deleting anything
 *
 * What it is (and is not):
 * - Built from the official fixtures in fixtures/official/A–H, time-shifted to "now"
 *   so default investigation windows and the 30-minute recent-human-change guard work.
 * - Lifecycle states (PLANNING / VERIFYING / RESOLVED / ESCALATED) are DEMO STATES
 *   written for testability. They are not outputs of LLM or scenario logic, and every
 *   run/analysis row is labelled `seed`.
 * - Uses the owner connection in DATABASE_URL (required for triggers + RLS). It never
 *   deletes and never touches Supabase Auth: it needs one existing operator profile
 *   (log in once through the UI first).
 *
 * Seed script lives outside src/ layers; it may import domain + infrastructure helpers.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import pg from 'pg';
import '../src/load-env.js';
import { planRemediation } from '../src/domain/engines/remediation-planning.engine.js';
import { normalizeRequestObservation } from '../src/domain/engines/telemetry-normalizer.js';
import {
  loadCompactFixture,
  locateOfficialFixture,
} from '../src/infrastructure/telemetry/fixture-compact-json.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_ROOT = path.resolve(__dirname, '../../fixtures');
const force = process.argv.includes('--force');
const BASE_BATCH = 'demo-v1';
const batch = force
  ? `${BASE_BATCH}-${new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14)}`
  : BASE_BATCH;

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is required in backend/.env (owner/postgres connection).');
  process.exit(1);
}

/** Deterministic UUID from a stable name (idempotent re-runs, stable demo IDs). */
function uid(name) {
  const h = createHash('sha1').update(`${batch}:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const sha = (v) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');

const NOW = Date.now();
/** Fixture window start is mapped to T0 = six minutes ago. */
const T0 = NOW - 6 * 60_000;

/**
 * Scenario profile: demo lifecycle target + attribution used when the state needs one.
 * `state` is the demo state to reach, not a computed result.
 */
const PROFILES = {
  A: { state: 'DETECTED', note: 'Connection pool collapsed — run Investigate (LLM) live.' },
  B: { state: 'DETECTED', note: 'Canary failing — run Investigate / Blast radius.' },
  C: { state: 'DETECTED', note: 'Mesh shedding — verify exclusion handling.' },
  D: {
    state: 'VERIFYING_PASSED',
    note: 'Retry amplification — fixed (demo); ready to CLOSE.',
    severity: 'SEV-3',
    cause: { type: 'TRAFFIC_CONTROL', service: 'payments-api', component: 'retry-policy' },
    controllerOwned: false,
    amplification: true,
  },
  E: {
    state: 'RESOLVED',
    note: 'One pod crashed — already closed; test reopen + audit trail.',
    severity: 'SEV-3',
    cause: { type: 'POD', service: 'payments-api', component: 'payments-api-7f9c' },
    pods: ['payments-api-7f9c'],
  },
  F: {
    state: 'PLANNING',
    note: 'Recent human change — safety must HOLD; then approve + execute.',
    severity: 'SEV-2',
    cause: { type: 'CONFIGURATION', service: 'payments-api', component: 'Deployment' },
    config: 'F',
  },
  G: {
    state: 'PLANNING',
    note: 'Competing controllers — safety must REFUSE; execution escalates.',
    severity: 'SEV-2',
    cause: { type: 'CONFIGURATION', service: 'ledger-service', component: 'Deployment' },
    config: 'G',
  },
  H: {
    state: 'VERIFYING_FAILED',
    note: 'Remediation failed — verification FAILED; cannot close; escalate.',
    severity: 'SEV-1',
    cause: { type: 'DEPENDENCY', service: 'payments-api', component: 'payments-api' },
  },
};

const CONFIG_SETUPS = {
  A: {
    service: 'payments-api',
    object: {
      kind: 'EnvoyCluster',
      name: 'envoy-cluster-payments',
      repository: 'infra/mesh',
      path: 'clusters/envoy-cluster-payments.yaml',
    },
  },
  F: {
    service: 'payments-api',
    object: {
      kind: 'Deployment',
      name: 'payments-api',
      repository: 'infra/services',
      path: 'deployments/payments-api.yaml',
    },
  },
  G: {
    service: 'ledger-service',
    object: {
      kind: 'Deployment',
      name: 'ledger-service',
      repository: 'infra/services',
      path: 'deployments/ledger-service.yaml',
    },
    controller: { name: 'flux-ledger', selfHeal: true, syncAllowed: false },
  },
};

const OBJECT_KIND_PREFERENCE = ['DestinationRule', 'Deployment', 'Rollout', 'VirtualService', 'Service'];

async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function loadOptionalCompact(scenario, artifact) {
  const located = await locateOfficialFixture({
    fixturesRoot: FIXTURES_ROOT,
    scenarioCode: scenario,
    artifact,
  });
  if (!located.path) return null;
  return loadCompactFixture(located.path);
}

const client = new pg.Client({
  connectionString: databaseUrl,
  ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
});

const summary = [];
const warnings = [];

/** @param {string} text @param {unknown[]} [params] */
const q = (text, params) => client.query(text, params);

async function audit(incidentId, eventType, note, entityType, entityId, actorId = null, after = null) {
  await q(
    `insert into ops.audit_events
       (incident_id, event_type, actor_id, actor_label, entity_type, entity_id, note, before_state, after_state)
     values ($1,$2,$3,$4,$5,$6,$7,null,$8::jsonb)`,
    [incidentId, eventType, actorId, actorId ? 'seed-as-operator' : 'seed-script', entityType, String(entityId), note, after ? JSON.stringify(after) : null],
  );
}

async function moveTo(incidentId, status) {
  await q(`update ops.incidents set status = $2::ops.incident_status where id = $1`, [incidentId, status]);
}

async function addEvidence(run, ev) {
  const id = uid(`ev:${run.code}:${ev.kind}:${ev.sourceKey}`);
  const payload = { ...ev.payload, seed: true };
  await q(
    `insert into ops.evidence_records
       (id, run_id, kind, source, source_key, service_id, observed_at, window_start, window_end,
        trace_id, span_id, request_key, query_locator, payload, content_digest)
     values ($1,$2,$3::ops.evidence_kind,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15)
     on conflict do nothing`,
    [
      id, run.id, ev.kind, ev.source, ev.sourceKey, ev.serviceId ?? null, ev.observedAt,
      ev.windowStart ?? null, ev.windowEnd ?? null, ev.traceId ?? null, ev.spanId ?? null,
      ev.requestKey ?? null, JSON.stringify(ev.locator ?? {}), JSON.stringify(payload), sha(payload),
    ],
  );
  run.evidenceIds.push(id);
  return id;
}

async function objectIdFor(serviceId, kind) {
  const res = await q(
    `select id, kind, name from ops.config_objects where service_id = $1 order by kind, name`,
    [serviceId],
  );
  if (res.rowCount === 0) return null;
  if (kind) {
    const exact = res.rows.find((r) => r.kind === kind);
    if (exact) return exact.id;
  }
  const rank = (k) => {
    const i = OBJECT_KIND_PREFERENCE.indexOf(k);
    return i < 0 ? OBJECT_KIND_PREFERENCE.length : i;
  };
  return [...res.rows].sort((a, b) => rank(a.kind) - rank(b.kind))[0].id;
}

async function ensureConfigObject(setup) {
  const o = setup.object;
  const res = await q(
    `insert into ops.config_objects (kind, name, service_id, repository, path)
     values ($1,$2,$3,$4,$5)
     on conflict (kind, namespace, name) do update set service_id = excluded.service_id
     returning id`,
    [o.kind, o.name, setup.service, o.repository, o.path],
  );
  return res.rows[0].id;
}

function computeBlast(observations) {
  const total = observations.length;
  const failed = observations.filter((o) => ['ERROR', 'REJECTED'].includes(o.outcome) && !o.meshRejected);
  const retries = observations.filter((o) => o.attemptNumber > 1);
  const failedKeys = new Set(failed.map((o) => o.requestKey ?? o.observationKey));
  const allKeys = new Set(observations.map((o) => o.requestKey ?? o.observationKey));
  return {
    total,
    failed: failed.length,
    retries: retries.length,
    userFailed: failedKeys.size,
    internalErrorRate: total ? failed.length / total : 0,
    userErrorRate: allKeys.size ? failedKeys.size / allKeys.size : 0,
    attemptsPerFailedRequest: failedKeys.size ? failed.length / failedKeys.size : 0,
    loadAmplification: allKeys.size ? Math.max(1, total / allKeys.size) : 1,
    services: [...new Set(failed.map((o) => o.serviceId))],
    routes: [...new Set(failed.map((o) => o.route))],
  };
}

async function seedScenario(code, operator, knownServices) {
  const profile = PROFILES[code];
  const located = await locateOfficialFixture({ fixturesRoot: FIXTURES_ROOT, scenarioCode: code, artifact: 'requests' });
  if (!located.path) {
    warnings.push(`Scenario ${code}: fixture missing (${located.missing.join('; ')}) — skipped`);
    return;
  }
  const fixture = await loadCompactFixture(located.path);
  const windowStartMs = Date.parse(fixture.windowStart);
  const shift = (iso) => new Date(T0 + Date.parse(iso) - windowStartMs).toISOString();

  const run = { code, id: uid(`run:${code}`), evidenceIds: [] };
  const runDigest = sha(fixture.rows);

  await q(
    `insert into ops.scenario_runs
       (id, scenario_code, source, fixture_version, fixture_digest, simulated_now, status, ended_at, assumptions)
     values ($1,$2,'FIXTURE',$3,$4,$5,'COMPLETED', now(), $6::jsonb)`,
    [
      run.id, code, fixture.fixtureVersion, runDigest, shift(fixture.windowStart),
      JSON.stringify({
        seed: true,
        seedBatch: batch,
        note: profile.note,
        fixturePath: path.relative(FIXTURES_ROOT, located.path),
        timeShiftMs: T0 - windowStartMs,
      }),
    ],
  );

  // --- Observations (time-shifted fixture rows) ---
  const observations = [];
  for (const row of fixture.rows) {
    const n = normalizeRequestObservation(row, { knownServiceIds: knownServices });
    const observedAt = shift(n.observedAt);
    observations.push({ ...n, observedAt });
    await q(
      `insert into ops.request_observations
         (id, run_id, observation_key, request_key, observed_at, service_id, route, outcome, status_code,
          attempt_number, is_canary, mesh_rejected, on_edge_path, latency_ms, trace_id, raw)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb)`,
      [
        uid(`obs:${code}:${n.observationKey}`), run.id, n.observationKey, n.requestKey, observedAt,
        n.serviceId, n.route, n.outcome, n.statusCode, n.attemptNumber, n.isCanary, n.meshRejected,
        n.onEdgePath, n.latencyMs, n.traceId, JSON.stringify({ ...(n.raw ?? {}), seed: true }),
      ],
    );
  }
  const observedTimes = observations.map((o) => o.observedAt).sort();
  const from = observedTimes[0];
  const to = observedTimes[observedTimes.length - 1];
  const primaryService =
    Object.entries(
      observations.reduce((acc, o) => ({ ...acc, [o.serviceId]: (acc[o.serviceId] ?? 0) + 1 }), {}),
    ).sort((a, b) => b[1] - a[1])[0][0];

  // --- Evidence ---
  await addEvidence(run, {
    kind: 'REQUEST', source: 'seed-fixture', sourceKey: runDigest.slice(0, 24), serviceId: primaryService,
    observedAt: to, windowStart: from, windowEnd: to,
    locator: { scenarioCode: code, fixturePath: path.relative(FIXTURES_ROOT, located.path) },
    payload: { observationCount: observations.length, fixtureDigest: runDigest, seedBatch: batch },
  });

  const logs = await loadOptionalCompact(code, 'logs');
  for (const [i, row] of (logs?.rows ?? []).entries()) {
    let flags = [];
    try { flags = JSON.parse(row.response_flags ?? '[]'); } catch { flags = []; }
    await addEvidence(run, {
      kind: 'LOG', source: 'seed-fixture-logs', sourceKey: `log-${i}`, serviceId: row.service_id,
      observedAt: shift(row.observed_at), locator: { service: row.service_id },
      payload: { level: row.level, message: row.message, response_flags: flags, reporter: 'seed-fixture' },
    });
  }

  const metrics = await loadOptionalCompact(code, 'metrics');
  for (const [i, row] of (metrics?.rows ?? []).entries()) {
    await addEvidence(run, {
      kind: 'METRIC', source: 'seed-fixture-metrics', sourceKey: `metric-${i}`, serviceId: row.service_id,
      observedAt: shift(row.observed_at), locator: { service: row.service_id },
      payload: { name: row.metric_name, labels: { service: row.service_id }, value: row.value, unit: null },
    });
  }

  // Trace evidence is derived directly from the fixture request rows (no invented spans).
  const seenTraces = new Set();
  for (const o of observations) {
    if (!o.traceId || seenTraces.has(o.traceId) || seenTraces.size >= 5) continue;
    seenTraces.add(o.traceId);
    await addEvidence(run, {
      kind: 'TRACE', source: 'seed-derived-from-requests', sourceKey: o.traceId, serviceId: o.serviceId,
      observedAt: o.observedAt, traceId: o.traceId, spanId: o.spanId ?? null, requestKey: o.requestKey,
      locator: { service: o.serviceId, traceId: o.traceId },
      payload: {
        traceId: o.traceId,
        spans: [{
          spanId: o.spanId ?? `${o.traceId}-s1`, parentSpanId: null, service: o.serviceId, kind: 'SERVER',
          attributes: { route: o.route, outcome: o.outcome, statusCode: o.statusCode, latencyMs: o.latencyMs },
        }],
      },
    });
  }

  // --- Configuration history (A, F, G) ---
  let revisionId = null;
  let revisionEvidenceId = null;
  const setup = CONFIG_SETUPS[code];
  const changes = setup ? await readJson(path.join(FIXTURES_ROOT, 'official', code, 'changes.json')) : null;
  if (setup && changes?.changes?.length) {
    const objectId = await ensureConfigObject(setup);
    for (const change of changes.changes) {
      const committedAt = shift(change.committedAt);
      const commitSha = sha(`${batch}:${change.changeId}`).slice(0, 40);
      const principal = { HUMAN: 'HUMAN', CONTROLLER: 'BOT', BOT: 'BOT' }[String(change.principalType).toUpperCase()] ?? 'UNKNOWN';
      const evId = await addEvidence(run, {
        kind: 'CONFIG_REVISION', source: 'seed-git', sourceKey: change.changeId, serviceId: setup.service,
        observedAt: committedAt, locator: { changeId: change.changeId },
        payload: {
          commitSha, author: change.author, principalType: principal, fieldPath: change.fieldPath,
          diff: { [change.fieldPath]: { previous: change.before, current: change.after } },
          summary: change.summary, objectKind: setup.object.kind, objectName: setup.object.name,
        },
      });
      // Same UUID in both tables (separate PKs): citing the evidence id or the revision id
      // resolves to the same config revision, and correlation never double-counts it.
      const revId = evId;
      await q(
        `insert into ops.config_revisions
           (id, run_id, object_id, evidence_id, field_path, previous_value, current_value, commit_sha,
            author, principal_type, committed_at, message, is_emergency, emergency_record_id)
         values ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13,$14)`,
        [
          revId, run.id, objectId, evId, change.fieldPath, JSON.stringify(change.before ?? null),
          JSON.stringify(change.after), commitSha, change.author, principal, committedAt,
          `[seed] ${change.summary}`, Boolean(change.isEmergency), change.emergencyRecordId ?? null,
        ],
      );
      revisionId = revId;
      revisionEvidenceId = evId;
    }
    if (setup.controller) {
      const observedAt = shift(changes.changes[0].committedAt);
      const ctrlEv = await addEvidence(run, {
        kind: 'CONTROLLER', source: 'seed-gitops', sourceKey: setup.controller.name, serviceId: setup.service,
        observedAt, locator: { controller: setup.controller.name },
        payload: {
          controller: setup.controller.name, selfHeal: setup.controller.selfHeal,
          syncAllowed: setup.controller.syncAllowed,
        },
      });
      await q(
        `insert into ops.controller_states (id, run_id, object_id, controller, self_heal, observed_at, evidence_id, sync_allowed)
         values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          uid(`ctrl:${code}`), run.id, objectId, setup.controller.name, setup.controller.selfHeal,
          observedAt, ctrlEv, setup.controller.syncAllowed,
        ],
      );
    }
  }

  // --- Incident (always inserted DETECTED; trigger-guarded transitions follow) ---
  const incidentId = uid(`incident:${code}`);
  const detectedAt = new Date(Math.min(Date.parse(to) + 2000, NOW - 1000)).toISOString();
  const summaryText = {
    A: 'Payments API failing: connection pool overflow / maxConnections (seeded scenario A)',
    B: 'Payments API canary failing (seeded scenario B)',
    C: 'Payments API mesh load shedding (seeded scenario C)',
    D: 'Payments API retry amplification (seeded scenario D)',
    E: 'Payments API single pod crash-looping (seeded scenario E)',
    F: 'Payments API errors after recent human change (seeded scenario F)',
    G: 'Ledger service errors with GitOps controller conflict (seeded scenario G)',
    H: 'Payments API persistent failures after remediation (seeded scenario H)',
  }[code];
  const isDetectedOnly = profile.state === 'DETECTED';
  await q(
    `insert into ops.incidents
       (id, run_id, service_id, summary, fingerprint, category, severity, severity_reason, detected_at)
     values ($1,$2,$3,$4,$5,$6::ops.error_category,'UNATTRIBUTED','Pending impact evaluation',$7)`,
    [
      incidentId, run.id, primaryService, summaryText, `seed:${batch}:${code}`,
      isDetectedOnly ? 'UNKNOWN' : 'INTERNAL_SYSTEM_ERROR', detectedAt,
    ],
  );
  await q(`insert into ops.incident_evidence (run_id, incident_id, evidence_id) select $1::uuid,$2::uuid,e from unnest($3::uuid[]) e`, [run.id, incidentId, run.evidenceIds]);
  await audit(incidentId, 'incident.detected', `Seeded incident for scenario ${code}: ${profile.note}`, 'incident', incidentId, null, { seedBatch: batch });

  const row = { code, runId: run.id, incidentId, service: primaryService, state: 'DETECTED', note: profile.note };
  if (isDetectedOnly) {
    summary.push(row);
    return;
  }

  // --- Downstream demo state (ATTRIBUTED → PLANNING → …) ---
  const blast = computeBlast(observations);
  if (profile.pods) blast.pods = profile.pods;

  await moveTo(incidentId, 'ATTRIBUTING');
  const analysisId = uid(`analysis:${code}`);
  await q(
    `insert into ops.ai_analysis_runs
       (id, incident_id, model, input_digest, input_evidence_ids, status, validated_output, completed_at, duration_ms)
     values ($1,$2,'seed (no LLM call)',$3,$4::uuid[],'SUCCEEDED',$5::jsonb, now(), 0)`,
    [
      analysisId, incidentId, runDigest, run.evidenceIds,
      JSON.stringify({ seed: true, note: 'Demo attribution written by seed script, not an LLM output' }),
    ],
  );
  const confirmed = ['VERIFYING_PASSED', 'RESOLVED', 'VERIFYING_FAILED'].includes(profile.state);
  const attributionId = uid(`attribution:${code}`);
  await q(
    `insert into ops.attributions
       (id, run_id, incident_id, analysis_id, revision_id, cause_type, status, causal_service_id, causal_component,
        explanation, ruled_out, missing_evidence, reviewer_id, reviewed_at, review_note)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'[]'::jsonb,'[]'::jsonb,$11,$12,$13)`,
    [
      attributionId, run.id, incidentId, analysisId,
      profile.cause.type === 'CONFIGURATION' ? revisionId : null,
      profile.cause.type, confirmed ? 'CONFIRMED' : 'PROPOSED', profile.cause.service, profile.cause.component,
      `[seed] ${profile.note}`,
      confirmed ? operator.user_id : null, confirmed ? new Date().toISOString() : null,
      confirmed ? 'Seeded confirmation' : null,
    ],
  );
  if (revisionEvidenceId && profile.cause.type === 'CONFIGURATION') {
    await q(
      `insert into ops.attribution_evidence (run_id, attribution_id, evidence_id, relation, explanation)
       values ($1,$2,$3,'SUPPORTS','Configuration revision matching the failing window')`,
      [run.id, attributionId, revisionEvidenceId],
    );
  }
  await moveTo(incidentId, 'ATTRIBUTED');
  await q(
    `update ops.incidents set severity = $2::ops.severity, severity_reason = $3, decision_status = $4 where id = $1`,
    [incidentId, profile.severity, `[seed] demo severity ${profile.severity} (use /severity to compute live)`, confirmed ? 'CONFIRMED' : 'PENDING'],
  );

  await q(
    `insert into ops.blast_radius_assessments
       (id, incident_id, internal_error_rate, user_error_rate, user_failed_requests, total_attempts, retry_attempts,
        failed_attempts, attempts_per_failed_request, load_amplification, affected_services, affected_routes,
        affected_pods, affected_journeys, counter_evidence, reason)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb,'[]'::jsonb,$14::jsonb,$15)`,
    [
      uid(`blast:${code}`), incidentId, blast.internalErrorRate, blast.userErrorRate, blast.userFailed, blast.total,
      blast.retries, blast.failed, blast.attemptsPerFailedRequest, blast.loadAmplification,
      JSON.stringify(blast.services), JSON.stringify(blast.routes), JSON.stringify(blast.pods ?? []),
      JSON.stringify([{ __meta: true, calculationBasis: 'seed from fixture rows', inputEvidenceIds: run.evidenceIds, severitySnapshot: { severity: profile.severity, reason: 'seeded' } }]),
      `[seed] computed directly from ${observations.length} fixture observations`,
    ],
  );

  // --- Remediation plan from the real deterministic planner ---
  const planId = uid(`plan:${code}`);
  const { plan } = planRemediation({
    planId,
    incidentId,
    version: 1,
    serviceId: primaryService,
    attribution: {
      causalServiceId: profile.cause.service,
      causalComponent: profile.cause.component,
      causeType: profile.cause.type,
      status: 'PROPOSED',
    },
    blastRadius: {
      affectedServices: blast.services,
      affectedPods: blast.pods ?? [],
      affectedRoutes: blast.routes,
      userFailedRequests: blast.userFailed,
      amplification: { loadAmplification: profile.amplification ? Math.max(blast.loadAmplification, 1.5) : blast.loadAmplification },
    },
    severity: profile.severity,
    evidenceIds: run.evidenceIds,
    controllerOwned: false,
  });
  await moveTo(incidentId, 'PLANNING');
  await q(
    `insert into ops.remediation_plans (id, incident_id, version, status, summary) values ($1,$2,1,$3,$4)`,
    [planId, incidentId, profile.state === 'RESOLVED' ? 'COMPLETED' : 'PROPOSED', `[seed] ${plan.summary}`],
  );
  const actionRows = [];
  for (const action of plan.actions) {
    const id = uid(`action:${code}:${action.position}`);
    const targetObjectId =
      (await objectIdFor(action.target)) ??
      (await objectIdFor(profile.cause.service, 'Deployment'));
    await q(
      `insert into ops.remediation_actions
         (id, incident_id, plan_id, position, ladder, target_object_id, target, arguments, action_digest,
          idempotency, reversible, blast_radius, preconditions, compensation, expected_outcome)
       values ($1,$2,$3,$4,$5::ops.ladder_level,$6,$7,$8::jsonb,$9,$10::ops.idempotency_class,$11,$12::jsonb,$13::jsonb,$14::jsonb,$15)`,
      [
        id, incidentId, planId, action.position, action.ladder, targetObjectId, action.target,
        JSON.stringify({
          ...action.arguments,
          _meta: {
            evidenceReferences: action.evidenceReferences,
            riskAssessment: action.riskAssessment,
            requiresApproval: action.requiresApproval,
          },
        }),
        action.actionDigest, action.idempotency, action.reversible, JSON.stringify(action.blastRadius ?? {}),
        JSON.stringify(action.preconditions ?? {}), JSON.stringify(action.compensation ?? null), action.expectedOutcome,
      ],
    );
    actionRows.push({ id, digest: action.actionDigest, ladder: action.ladder, requiresApproval: action.requiresApproval, targetObjectId });
  }
  await audit(incidentId, 'remediation.proposed', `[seed] plan ${plan.summary}`, 'remediation_plan', planId, null, { ladders: actionRows.map((a) => a.ladder) });

  row.state = 'PLANNING';
  row.actions = actionRows.map((a) => `${a.ladder}:${a.id}`);
  row.planId = planId;

  if (profile.state === 'PLANNING') {
    summary.push(row);
    return;
  }

  // --- Executed states (D, E, H): approval → safety → execution → verification ---
  const executed = actionRows[0];
  const safetyId = uid(`safety:${code}`);
  const policy = await q(`select id from ops.safety_policies where active limit 1`);
  await q(
    `insert into ops.safety_checks (id, action_id, policy_id, decision, guards, reason)
     values ($1,$2,$3,'ALLOW',$4::jsonb,$5)`,
    [
      safetyId, executed.id, policy.rows[0].id,
      JSON.stringify([{ guard: 'seed_history', decision: 'ALLOW', reason: 'Historical seeded execution', evidence: [] }]),
      '[seed] historical ALLOW for seeded execution',
    ],
  );
  let approvalId = null;
  if (executed.requiresApproval) {
    approvalId = uid(`approval:${code}`);
    await q(
      `insert into ops.approvals (id, action_id, action_digest, decision, reviewer_id, rationale)
       values ($1,$2,$3,'APPROVED',$4,'[seed] historical approval')`,
      [approvalId, executed.id, executed.digest, operator.user_id],
    );
  }
  await moveTo(incidentId, 'EXECUTING');
  const executionId = uid(`execution:${code}`);
  const fieldPath = 'spec.replicas';
  await q(
    `insert into ops.action_executions
       (id, incident_id, action_id, idempotency_key, action_digest, status, actor_id, actor_label, safety_check_id,
        approval_id, before_state, after_state, outcome, started_at, completed_at)
     values ($1,$2,$3,$4,$5,'SUCCEEDED',$6,$12,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb, now(), now())`,
    [
      executionId, incidentId, executed.id, `seed-${batch}-${code}`, executed.digest, operator.user_id, safetyId, approvalId,
      JSON.stringify({ value: null, version: 0, fieldPath }),
      JSON.stringify({ value: { applied: executed.ladder, seed: true }, version: 1, fieldPath }),
      JSON.stringify({ adapterStatus: 'executed', message: '[seed] simulated historical execution', details: { mode: 'simulated' } }),
      operator.role,
    ],
  );
  if (executed.targetObjectId) {
    await q(
      `insert into ops.simulated_config_state (run_id, object_id, field_path, value, version)
       values ($1,$2,$3,$4::jsonb,1) on conflict do nothing`,
      [run.id, executed.targetObjectId, fieldPath, JSON.stringify({ applied: executed.ladder, seed: true })],
    );
  }
  await q(
    `insert into ops.outbox_events (id, event_type, aggregate_id, dedupe_key, payload, status, processed_at)
     values ($1,'remediation.execution.succeeded',$2,$3,$4::jsonb,'DONE', now())`,
    [uid(`outbox:${code}`), incidentId, `seed:${batch}:exec-ok:${code}`, JSON.stringify({ executionId, actionId: executed.id, seed: true })],
  );
  await audit(incidentId, 'remediation.executed', `[seed] simulated execution of ${executed.ladder}`, 'action_execution', executionId, operator.user_id);
  await moveTo(incidentId, 'VERIFYING');

  const passed = profile.state !== 'VERIFYING_FAILED';
  const verificationId = uid(`verification:${code}`);
  await q(
    `insert into ops.verifications
       (id, run_id, incident_id, execution_id, cause_removed, symptom_resolved, result, reason, evidence)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [
      verificationId, run.id, incidentId, executionId, passed, passed, passed ? 'PASSED' : 'FAILED',
      passed ? '[seed] symptom resolved after execution' : '[seed] errors persist after execution — remediation failed',
      JSON.stringify([{ seed: true, evidenceIds: run.evidenceIds.slice(0, 3) }]),
    ],
  );
  await audit(incidentId, passed ? 'verification.passed' : 'verification.failed', `[seed] verification ${passed ? 'PASSED' : 'FAILED'}`, 'verification', verificationId, operator.user_id);
  row.state = passed ? 'VERIFYING (PASSED, awaiting close)' : 'VERIFYING (FAILED)';
  row.verificationId = verificationId;

  if (profile.state === 'RESOLVED') {
    await q(
      `insert into ops.incident_closures
         (id, incident_id, verification_id, closed_by, rationale, budget_consumed_failures, budget_consumed_percent, budget_basis)
       values ($1,$2,$3,$4,'[seed] closed after passed verification',$5,NULL,'ESTIMATED')`,
      [uid(`closure:${code}`), incidentId, verificationId, operator.user_id, blast.failed],
    );
    await moveTo(incidentId, 'RESOLVED');
    await audit(incidentId, 'incident.closed', '[seed] human closure', 'incident', incidentId, operator.user_id);
    row.state = 'RESOLVED';
  }
  summary.push(row);
}

/**
 * Remove ONLY seed-tagged scenario runs (assumptions.seed = true) and everything hanging
 * off them, including state created by testing against those incidents. Child-first;
 * append-only triggers are disabled for the delete inside one transaction.
 */
async function resetSeedData() {
  const runs = await q(`select id from ops.scenario_runs where assumptions->>'seed' = 'true'`);
  const runIds = runs.rows.map((r) => r.id);
  if (runIds.length === 0) {
    console.log('Reset: no seed-tagged runs found.');
    return;
  }
  const immutable = [
    'audit_events', 'evidence_records', 'request_observations', 'config_revisions',
    'incident_closures', 'approvals', 'verifications', 'remediation_actions',
  ];
  for (const t of immutable) await q(`alter table ops.${t} disable trigger user`);

  const inc = `(select id from ops.incidents where run_id = any($1::uuid[]))`;
  const act = `(select id from ops.remediation_actions where incident_id in ${inc})`;
  const steps = [
    `delete from ops.action_replays where execution_id in (select id from ops.action_executions where incident_id in ${inc})`,
    `delete from ops.incident_closures where incident_id in ${inc}`,
    `delete from ops.verifications where incident_id in ${inc}`,
    `delete from ops.action_executions where incident_id in ${inc}`,
    `delete from ops.approvals where action_id in ${act}`,
    `delete from ops.safety_checks where action_id in ${act}`,
    `delete from ops.remediation_actions where incident_id in ${inc}`,
    `delete from ops.remediation_plans where incident_id in ${inc}`,
    `delete from ops.outbox_events where aggregate_id in ${inc}`,
    `delete from ops.audit_events where incident_id in ${inc}`,
    `delete from ops.blast_radius_assessments where incident_id in ${inc}`,
    `delete from ops.attribution_evidence where run_id = any($1::uuid[])`,
    `delete from ops.attributions where run_id = any($1::uuid[])`,
    `delete from ops.ai_analysis_runs where incident_id in ${inc}`,
    `delete from ops.incident_evidence where run_id = any($1::uuid[])`,
    `delete from ops.error_events where run_id = any($1::uuid[])`,
    `delete from ops.incidents where run_id = any($1::uuid[])`,
    `delete from ops.controller_states where run_id = any($1::uuid[])`,
    `delete from ops.config_revisions where run_id = any($1::uuid[])`,
    `delete from ops.simulated_config_state where run_id = any($1::uuid[])`,
    `delete from ops.burn_evaluations where run_id = any($1::uuid[])`,
    `delete from ops.sli_evaluations where run_id = any($1::uuid[])`,
    `delete from ops.error_budget_snapshots where run_id = any($1::uuid[])`,
    `delete from ops.ingestion_issues where run_id = any($1::uuid[])`,
    `delete from ops.evidence_records where run_id = any($1::uuid[])`,
    `delete from ops.request_observations where run_id = any($1::uuid[])`,
    `delete from ops.scenario_runs where id = any($1::uuid[])`,
  ];
  for (const sql of steps) {
    await q(sql, [runIds]);
  }
  for (const t of immutable) await q(`alter table ops.${t} enable trigger user`);
  console.log(`Reset: removed ${runIds.length} seed-tagged runs and their dependents.`);
}

await client.connect();
try {
  if (process.argv.includes('--reset')) {
    await client.query('begin');
    await resetSeedData();
    await client.query('commit');
  }

  const existing = await q(`select count(*)::int as n from ops.scenario_runs where assumptions->>'seedBatch' = $1`, [batch]);
  if (existing.rows[0].n > 0) {
    console.log(`Seed batch "${batch}" already present (${existing.rows[0].n} runs). Nothing to do.`);
    console.log('Use "npm run db:seed -- --force" for a fresh batch with new timestamps.');
    process.exit(0);
  }

  const operatorRes = await q(
    `select user_id, display_name, role from ops.operator_profiles where active
     order by (role = 'ADMIN') desc, created_at asc limit 1`,
  );
  const operator = operatorRes.rows[0];
  if (!operator) {
    console.error(
      'No active operator profile found. Log in once through the UI (auto-provision) or insert an\n' +
        'ops.operator_profiles row for a Supabase Auth user, then re-run the seed.',
    );
    process.exit(1);
  }
  if (!['ADMIN', 'SRE', 'PLATFORM_ENGINEER', 'ENGINEERING_MANAGER'].includes(operator.role)) {
    warnings.push(`Operator ${operator.display_name} has role ${operator.role}; use an ADMIN account for approve/execute/close tests.`);
  }

  const services = await q(`select id from ops.services`);
  const knownServices = new Set(services.rows.map((r) => r.id));

  await client.query('begin');
  for (const code of Object.keys(PROFILES)) {
    await seedScenario(code, operator, knownServices);
  }
  await client.query('commit');

  console.log(`\nSeed batch "${batch}" committed. Operator used for historical rows: ${operator.display_name} (${operator.role})\n`);
  console.table(summary.map((s) => ({ scenario: s.code, service: s.service, state: s.state, incidentId: s.incidentId })));
  for (const s of summary) {
    console.log(`${s.code}: run=${s.runId}`);
    if (s.actions) console.log(`   actions: ${s.actions.join(', ')}`);
  }
  for (const w of warnings) console.warn('WARN:', w);
} catch (error) {
  await client.query('rollback').catch(() => {});
  console.error('Seed failed and was rolled back:', error.message);
  if (error.detail) console.error('detail:', error.detail);
  process.exitCode = 1;
} finally {
  await client.end();
}
