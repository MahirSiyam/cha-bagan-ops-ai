import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Legend,
} from 'recharts';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { MetricTile } from '../../components/ui/MetricTile.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';
import { formatPercent } from '../../lib/status.js';

const SCENARIOS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

const DEFAULT_EXCLUSIONS = [
  'ACTIVE_CANARY',
  'MESH_LOCAL_REJECTION',
  'DUPLICATE_RETRY',
  'OFF_EDGE_PATH',
];

/**
 * Normalize API / DB observation rows for SLO engines.
 * @param {any} row
 * @param {string} fallbackServiceId
 */
function toEngineObservation(row, fallbackServiceId) {
  const observedAt = row.observedAt ?? row.observed_at;
  const observationKey = row.observationKey ?? row.observation_key;
  const serviceId = row.serviceId ?? row.service_id ?? fallbackServiceId;
  const route = row.route;
  const outcome = row.outcome;
  if (!observedAt || !observationKey || !serviceId || !route || !outcome) return null;
  const onEdgePath = row.onEdgePath ?? row.on_edge_path;
  return {
    observationKey: String(observationKey),
    requestKey: row.requestKey ?? row.request_key ?? null,
    serviceId: String(serviceId),
    route: String(route),
    outcome: String(outcome).toUpperCase(),
    statusCode: row.statusCode ?? row.status_code ?? null,
    attemptNumber: Number(row.attemptNumber ?? row.attempt_number ?? 1),
    isCanary: Boolean(row.isCanary ?? row.is_canary),
    meshRejected: Boolean(row.meshRejected ?? row.mesh_rejected),
    // Missing onEdgePath must not invent edge eligibility.
    onEdgePath: onEdgePath == null ? false : Boolean(onEdgePath),
    observedAt: String(observedAt),
    latencyMs: row.latencyMs ?? row.latency_ms ?? null,
    merchantId: row.merchantId ?? row.merchant_id ?? row.raw?.merchantId ?? null,
    pod: row.pod ?? row.raw?.pod,
  };
}

/**
 * @param {any[]} observations
 */
function windowFromObservations(observations) {
  const times = observations
    .map((o) => Date.parse(o.observedAt))
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => a - b);
  if (times.length === 0) {
    const now = Date.now();
    return {
      windowStart: new Date(now - 3600_000).toISOString(),
      windowEnd: new Date(now).toISOString(),
      spanSeconds: 3600,
    };
  }
  return {
    windowStart: new Date(times[0]).toISOString(),
    windowEnd: new Date(times[times.length - 1]).toISOString(),
    spanSeconds: Math.max(1, (times[times.length - 1] - times[0]) / 1000),
  };
}

export function SloPage() {
  return (
    <RequireAuth>
      <SloBody />
    </RequireAuth>
  );
}

function SloBody() {
  const { token, can } = useOperator();
  const qc = useQueryClient();

  const [serviceId, setServiceId] = useState('payments-api');
  const [objective, setObjective] = useState('0.999');
  const [scenarioCode, setScenarioCode] = useState('B');
  const [runId, setRunId] = useState('');
  const [error, setError] = useState(/** @type {string|null} */ (null));

  const [lastEval, setLastEval] = useState(/** @type {any} */ (null));
  const [lastBurn, setLastBurn] = useState(/** @type {any} */ (null));
  const [lastBudget, setLastBudget] = useState(/** @type {any} */ (null));
  const [lastHistorical, setLastHistorical] = useState(/** @type {any} */ (null));
  const [latencyThresholdMs, setLatencyThresholdMs] = useState('200');
  const [budgetingStrategy, setBudgetingStrategy] = useState('OCCURRENCES');
  const [minEligible, setMinEligible] = useState('20');

  const servicesQuery = useQuery({
    queryKey: ['directory', 'services', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.services(token),
  });

  const configsQuery = useQuery({
    queryKey: ['directory', 'slo', token, serviceId],
    enabled: Boolean(token) && Boolean(serviceId),
    queryFn: () => opsApi.sloConfigs(token, serviceId),
  });

  const evidenceQuery = useQuery({
    queryKey: ['telemetry', 'evidence', runId, serviceId, token],
    enabled: Boolean(token) && Boolean(runId),
    queryFn: () =>
      opsApi.retrieveEvidence(token, runId, {
        serviceId: serviceId || undefined,
        includeObservations: true,
      }),
  });

  const evaluationsQuery = useQuery({
    queryKey: ['slo', 'evaluations', runId, token],
    enabled: Boolean(token) && Boolean(runId) && Boolean(lastEval),
    queryFn: () => opsApi.listSloEvaluations(token, runId),
    retry: false,
  });

  // Sync objective from directory SLO config when service/config loads.
  useEffect(() => {
    const cfg = configsQuery.data?.configs?.[0];
    if (cfg?.objective != null) {
      setObjective(String(cfg.objective));
    }
  }, [configsQuery.data]);

  const activeConfig = configsQuery.data?.configs?.[0] ?? null;
  const exclusionRules = Array.isArray(activeConfig?.exclusionRules)
    ? activeConfig.exclusionRules
    : DEFAULT_EXCLUSIONS;

  const apiObservations = useMemo(() => {
    const rows = evidenceQuery.data?.observations ?? [];
    return rows
      .map((row) => toEngineObservation(row, serviceId))
      .filter(Boolean)
      .filter((o) => o.serviceId === serviceId || !serviceId);
  }, [evidenceQuery.data, serviceId]);

  const windowMeta = useMemo(
    () => windowFromObservations(apiObservations),
    [apiObservations],
  );

  const burnChart = useMemo(() => {
    const tiers =
      lastBurn?.result?.tiers ?? lastBurn?.tiers ?? lastBurn?.evaluation?.tiers ?? [];
    if (!Array.isArray(tiers) || tiers.length === 0) return [];
    return tiers.map((t, idx) => ({
      name: t.tier != null ? `T${t.tier}` : `W${idx + 1}`,
      burn: Number(t.longWindow?.burnRate ?? t.burnRate ?? t.value ?? 0),
      threshold: Number(t.threshold ?? 0),
    }));
  }, [lastBurn]);

  const replayMutation = useMutation({
    mutationFn: () =>
      opsApi.replayFixture(token, {
        scenarioCode,
        serviceId: serviceId || undefined,
        // SLO analysis page: do not open incidents as a side effect of viewing SLOs.
        detect: false,
      }),
    onSuccess: async (data) => {
      const nextRunId = String(data.runId ?? '');
      setRunId(nextRunId);
      setLastEval(null);
      setLastBurn(null);
      setLastBudget(null);
      setError(null);
      await qc.invalidateQueries({ queryKey: ['telemetry', 'evidence'] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Replay failed');
    },
  });

  const evaluateSliMutation = useMutation({
    mutationFn: async () => {
      if (apiObservations.length === 0) {
        throw new Error(
          'No observations from API. Replay a scenario (or paste a run ID) first.',
        );
      }
      if (!runId) {
        throw new Error('Replay a scenario (or paste a run ID) before evaluating SLI.');
      }
      return opsApi.evaluateSli(token, {
        runId,
        sloConfigId: activeConfig?.id,
        serviceId,
        windowStart: windowMeta.windowStart,
        windowEnd: windowMeta.windowEnd,
        objective: Number(objective),
        exclusionRules,
        observations: apiObservations,
        persist: Boolean(activeConfig?.id),
      });
    },
    onSuccess: (data) => {
      setLastEval(data);
      setLastBurn(null);
      setLastBudget(null);
      setError(null);
      if (runId) {
        void qc.invalidateQueries({ queryKey: ['slo', 'evaluations', runId] });
      }
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'SLI evaluation failed');
    },
  });

  const evaluateBurnMutation = useMutation({
    mutationFn: async () => {
      if (apiObservations.length === 0) {
        throw new Error('No observations from API. Replay a scenario first.');
      }
      if (!runId) {
        throw new Error('Replay a scenario (or paste a run ID) before evaluating burn rate.');
      }
      return opsApi.evaluateBurnRate(token, {
        runId,
        sloConfigId: activeConfig?.id,
        serviceId,
        evaluatedAt: windowMeta.windowEnd,
        objective: Number(objective),
        exclusionRules,
        observations: apiObservations,
        telemetrySpanSeconds: Math.ceil(windowMeta.spanSeconds),
        persist: Boolean(activeConfig?.id),
      });
    },
    onSuccess: (data) => {
      setLastBurn(data);
      setError(null);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Burn-rate evaluation failed');
    },
  });

  const evaluateBudgetMutation = useMutation({
    mutationFn: async () => {
      if (apiObservations.length === 0) {
        throw new Error('No observations from API. Replay a scenario first.');
      }
      if (!runId) {
        throw new Error('Replay a scenario (or paste a run ID) before calculating error budget.');
      }
      const windowDays = Number(activeConfig?.windowDays ?? 30);
      return opsApi.errorBudget(token, {
        runId,
        sloConfigId: activeConfig?.id,
        serviceId,
        windowStart: windowMeta.windowStart,
        windowEnd: windowMeta.windowEnd,
        objective: Number(objective),
        windowDays,
        exclusionRules,
        observations: apiObservations,
        telemetrySpanSeconds: Math.ceil(windowMeta.spanSeconds),
        persist: Boolean(activeConfig?.id),
      });
    },
    onSuccess: (data) => {
      setLastBudget(data);
      setError(null);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Budget calculation failed');
    },
  });

  const updateMutation = useMutation({
    mutationFn: (body) => opsApi.updateSloConfig(token, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['directory', 'slo'] }),
  });

  const merchantsQuery = useQuery({
    queryKey: ['v1', 'merchants', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.listMerchants(token),
  });

  const merchantIds = useMemo(
    () => (merchantsQuery.data?.items ?? []).map((m) => m.id).filter(Boolean),
    [merchantsQuery.data],
  );

  const alertsQuery = useQuery({
    queryKey: ['v1', 'alerts', token, serviceId],
    enabled: Boolean(token) && Boolean(lastHistorical),
    queryFn: () => opsApi.listSloAlerts(token, { serviceId, status: 'FIRING' }),
  });

  const historicalMutation = useMutation({
    mutationFn: async () => {
      if (apiObservations.length === 0) {
        throw new Error('No observations from API. Replay a scenario first.');
      }
      // Prefer merchantId already on DB observations; otherwise distribute API merchant directory IDs.
      const withMerchants = apiObservations.map((o, idx) => ({
        ...o,
        merchantId:
          o.merchantId ??
          (merchantIds.length > 0 ? merchantIds[idx % merchantIds.length] : undefined),
      }));
      return opsApi.evaluateHistoricalSlo(token, {
        runId: runId || undefined,
        sloConfigId: activeConfig?.id,
        serviceId,
        windowStart: windowMeta.windowStart,
        windowEnd: windowMeta.windowEnd,
        evaluatedAt: windowMeta.windowEnd,
        objective: Number(objective),
        exclusionRules,
        observations: withMerchants,
        merchantObservations: withMerchants,
        latencyThresholdMs: Number(latencyThresholdMs),
        latencyObjective: 0.99,
        budgetingStrategy,
        minEligibleRequests: Number(minEligible),
        persist: Boolean(runId && activeConfig?.id),
      });
    },
    onSuccess: (data) => {
      setLastHistorical(data);
      setError(null);
      void qc.invalidateQueries({ queryKey: ['v1', 'alerts'] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Historical SLO evaluation failed');
    },
  });

  const serviceOptions = servicesQuery.data?.services ?? servicesQuery.data ?? [];
  const serviceList = Array.isArray(serviceOptions)
    ? serviceOptions
    : serviceOptions?.items ?? [];

  const sliValue = lastEval?.result?.sli ?? lastEval?.sli ?? null;
  const rawError = lastEval?.result?.rawErrorRate ?? null;
  const coverage = lastEval?.result?.coverage ?? null;
  const exclusions = lastEval?.result?.exclusions ?? null;

  const busy =
    replayMutation.isPending ||
    evaluateSliMutation.isPending ||
    evaluateBurnMutation.isPending ||
    evaluateBudgetMutation.isPending ||
    historicalMutation.isPending;

  const hist = lastHistorical?.result ?? null;
  const merchantRows = hist?.merchants?.merchants ?? [];
  const latency = hist?.latency ?? null;
  const coverageR8 = hist?.coverage ?? null;
  const burnTiers = hist?.burn?.tiers ?? [];
  const strategyComparison = hist?.strategyComparison ?? null;

  return (
    <div>
      <PageHeader
        title="SLO & Error Budget"
        description="Loads services, SLO configs, and telemetry observations from Express APIs. Evaluate SLI / burn / budget against that live data — engines never invent empty-window values."
      />

      <Panel className="mb-4" title="1. Source data from APIs">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <label className="text-sm">
            <span className="ops-label">Service (directory)</span>
            <select
              className="ops-input mt-1"
              value={serviceId}
              onChange={(e) => {
                setServiceId(e.target.value);
                setLastEval(null);
                setLastBurn(null);
                setLastBudget(null);
              }}
            >
              {serviceList.length === 0 ? (
                <option value={serviceId}>{serviceId}</option>
              ) : (
                serviceList.map((s) => {
                  const id = typeof s === 'string' ? s : s.id;
                  const label = typeof s === 'string' ? s : s.name ?? s.id;
                  return (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  );
                })
              )}
            </select>
          </label>

          <label className="text-sm">
            <span className="ops-label">Objective (from SLO config API)</span>
            <input
              className="ops-input mt-1"
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
            />
          </label>

          <label className="text-sm">
            <span className="ops-label">Fixture scenario</span>
            <select
              className="ops-input mt-1"
              value={scenarioCode}
              onChange={(e) => setScenarioCode(e.target.value)}
            >
              {SCENARIOS.map((code) => (
                <option key={code} value={code}>
                  Scenario {code}
                </option>
              ))}
            </select>
          </label>

          <label className="text-sm">
            <span className="ops-label">Run ID (telemetry API)</span>
            <input
              className="ops-input mt-1 font-mono text-xs"
              value={runId}
              onChange={(e) => setRunId(e.target.value.trim())}
              placeholder="UUID after replay"
            />
          </label>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="ops-btn-primary"
            disabled={busy}
            onClick={() => replayMutation.mutate()}
          >
            {replayMutation.isPending
              ? 'Replaying…'
              : `Replay ${scenarioCode} → load observations`}
          </button>
          <Link className="ops-btn" to="/simulation">
            Simulation Lab
          </Link>
          {runId ? (
            <Link className="ops-btn" to={`/evidence?runId=${encodeURIComponent(runId)}`}>
              Open evidence
            </Link>
          ) : null}
        </div>

        <div className="mt-3 text-xs text-slate-600">
          {servicesQuery.isLoading ? <p>Loading services…</p> : null}
          {configsQuery.isLoading ? <p>Loading SLO configs…</p> : null}
          {evidenceQuery.isFetching ? <p>Fetching observations for run…</p> : null}
          <p>
            Observations from API:{' '}
            <span className="font-medium text-slate-900">{apiObservations.length}</span>
            {runId ? (
              <>
                {' '}
                · run <span className="font-mono">{runId.slice(0, 8)}…</span>
              </>
            ) : null}
            {activeConfig ? (
              <>
                {' '}
                · config v{activeConfig.version} · windowDays{' '}
                {activeConfig.windowDays ?? 30}
              </>
            ) : (
              ' · no directory SLO config (using defaults)'
            )}
          </p>
        </div>
      </Panel>

      <Panel className="mb-4" title="2. Evaluate against API observations">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="ops-btn-primary"
            disabled={busy || apiObservations.length === 0}
            onClick={() => evaluateSliMutation.mutate()}
          >
            {evaluateSliMutation.isPending ? 'Evaluating…' : 'Evaluate SLI'}
          </button>
          <button
            type="button"
            className="ops-btn"
            disabled={busy || apiObservations.length === 0}
            onClick={() => evaluateBurnMutation.mutate()}
          >
            {evaluateBurnMutation.isPending ? 'Burn…' : 'Burn rate'}
          </button>
          <button
            type="button"
            className="ops-btn"
            disabled={busy || apiObservations.length === 0}
            onClick={() => evaluateBudgetMutation.mutate()}
          >
            {evaluateBudgetMutation.isPending ? 'Budget…' : 'Error budget'}
          </button>
        </div>
        {apiObservations.length === 0 ? (
          <p className="mt-2 text-sm text-amber-800">
            No observations yet. Click Replay, or paste a run ID from Simulation Lab.
          </p>
        ) : (
          <p className="mt-2 text-xs text-slate-500">
            Window {windowMeta.windowStart} → {windowMeta.windowEnd} (
            {Math.round(windowMeta.spanSeconds)}s span from stored telemetry).
          </p>
        )}
      </Panel>

      {error ? (
        <div className="mb-4">
          <StatePanel variant="error" message={error} />
        </div>
      ) : null}
      {evidenceQuery.isError ? (
        <div className="mb-4">
          <StatePanel variant="degraded" message={evidenceQuery.error.message} />
        </div>
      ) : null}
      {coverage === 'NO_DATA' ? (
        <div className="mb-4">
          <StatePanel
            variant="insufficient"
            message="API returned observations but none were eligible after exclusions — values are not fabricated."
          />
        </div>
      ) : null}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricTile label="SLI" value={sliValue == null ? '—' : formatPercent(sliValue)} />
        <MetricTile
          label="Raw error rate"
          value={rawError == null ? '—' : formatPercent(rawError)}
        />
        <MetricTile
          label="Eligible count"
          value={
            lastEval?.result?.eligibleCount != null
              ? String(lastEval.result.eligibleCount)
              : '—'
          }
        />
        <MetricTile
          label="Remaining budget"
          value={lastBudget?.readable?.remainingBudgetPercent ?? '—'}
        />
        <MetricTile
          label="Budget consumed"
          value={lastBudget?.readable?.consumedOfBudgetPercent ?? '—'}
        />
      </div>
      {lastBudget?.readable?.summary ? (
        <p className="mb-4 text-sm text-slate-600">{lastBudget.readable.summary}</p>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Burn-rate chart (from evaluate-burn-rate API)">
          {burnChart.length === 0 ? (
            <StatePanel
              variant="empty"
              message="Run Burn rate after observations are loaded."
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={burnChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Legend />
                  <Line
                    type="monotone"
                    dataKey="burn"
                    name="Burn"
                    stroke="#0f766e"
                    strokeWidth={2}
                    dot
                  />
                  <Line
                    type="monotone"
                    dataKey="threshold"
                    name="Threshold"
                    stroke="#ca8a04"
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel title="Exclusions (from evaluate-sli API)">
          <pre className="max-h-64 overflow-auto rounded bg-slate-50 p-3 text-xs">
            {JSON.stringify(
              {
                coverage,
                observedCount: lastEval?.result?.observedCount ?? null,
                eligibleCount: lastEval?.result?.eligibleCount ?? null,
                exclusions,
                canaryHealth: exclusions?.canaryHealth ?? null,
                meshShed: exclusions?.meshShed ?? null,
                counterfactuals: lastEval?.result?.counterfactuals ?? null,
              },
              null,
              2,
            )}
          </pre>
        </Panel>

        <Panel title="Active SLO configuration" description="GET /api/directory/slo-configs">
          {configsQuery.isLoading ? <StatePanel variant="loading" /> : null}
          {configsQuery.isError ? (
            <StatePanel variant="degraded" message={configsQuery.error.message} />
          ) : (
            <ul className="space-y-2 text-sm">
              {(configsQuery.data?.configs ?? []).map((cfg) => (
                <li key={cfg.id} className="rounded border border-slate-100 px-3 py-2">
                  <p className="font-medium">
                    {cfg.serviceId} v{cfg.version}
                  </p>
                  <p className="text-slate-600">
                    Objective {cfg.objective}
                    {cfg.windowDays != null ? ` · ${cfg.windowDays}d window` : ''}
                  </p>
                </li>
              ))}
              {(configsQuery.data?.configs ?? []).length === 0 ? (
                <p className="text-slate-500">
                  No active configs — evaluations still run with the objective field above.
                </p>
              ) : null}
            </ul>
          )}
        </Panel>

        <Panel title="Edit SLO policy" description="POST /api/slo/update-config">
          <button
            type="button"
            className="ops-btn-primary"
            disabled={!can('UPDATE_SLO_CONFIGURATION') || updateMutation.isPending}
            onClick={() =>
              updateMutation.mutate({
                serviceId,
                objective: Number(objective),
              })
            }
          >
            {updateMutation.isPending ? 'Saving…' : 'Save objective version'}
          </button>
          {updateMutation.isError ? (
            <p className="mt-2 text-sm text-red-700">{updateMutation.error.message}</p>
          ) : null}
          {updateMutation.isSuccess ? (
            <p className="mt-2 text-sm font-semibold text-ops-ink">Configuration updated via API.</p>
          ) : null}
        </Panel>

        <Panel
          className="xl:col-span-2"
          title="Persisted SLI evaluations"
          description="GET /api/slo/evaluations?runId=… (after Evaluate with a real run)"
        >
          {!runId ? (
            <StatePanel variant="empty" message="Replay a scenario to obtain a run ID." />
          ) : evaluationsQuery.isLoading ? (
            <StatePanel variant="loading" />
          ) : evaluationsQuery.isError ? (
            <StatePanel variant="degraded" message={evaluationsQuery.error.message} />
          ) : (
            <pre className="max-h-48 overflow-auto rounded bg-slate-50 p-3 text-xs">
              {JSON.stringify(evaluationsQuery.data ?? { evaluations: [] }, null, 2)}
            </pre>
          )}
        </Panel>
      </div>

      <Panel
        className="mt-4 mb-4"
        title="R8 — Historical SLO, latency & merchant reliability"
        description="POST /api/v1/slo/evaluate-historical — coverage, counter resets, Occurrences/Timeslices, four burn tiers"
      >
        <div className="grid gap-3 md:grid-cols-3">
          <label className="text-sm">
            <span className="ops-label">Latency threshold (ms)</span>
            <input
              className="ops-input mt-1"
              value={latencyThresholdMs}
              onChange={(e) => setLatencyThresholdMs(e.target.value)}
            />
          </label>
          <label className="text-sm">
            <span className="ops-label">Budgeting strategy</span>
            <select
              className="ops-input mt-1"
              value={budgetingStrategy}
              onChange={(e) => setBudgetingStrategy(e.target.value)}
            >
              <option value="OCCURRENCES">Occurrences</option>
              <option value="TIMESLICES">Timeslices</option>
            </select>
          </label>
          <label className="text-sm">
            <span className="ops-label">Min eligible (low-traffic)</span>
            <input
              className="ops-input mt-1"
              value={minEligible}
              onChange={(e) => setMinEligible(e.target.value)}
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="ops-btn-primary"
            disabled={busy || apiObservations.length === 0}
            onClick={() => historicalMutation.mutate()}
          >
            {historicalMutation.isPending ? 'Evaluating R8…' : 'Evaluate historical SLO (R8)'}
          </button>
          {activeConfig?.id ? (
            <button
              type="button"
              className="ops-btn"
              disabled={!token}
              onClick={async () => {
                try {
                  // JSON envelope includes yaml text — apiFetch cannot parse text/yaml responses.
                  const exported = await opsApi.exportSlo(token, activeConfig.id, 'json');
                  const body = exported.yaml ?? JSON.stringify(exported, null, 2);
                  const blob = new Blob([body], {
                    type: exported.yaml ? 'text/yaml' : 'application/json',
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `slo-${activeConfig.serviceId || 'export'}.${exported.yaml ? 'yaml' : 'json'}`;
                  a.click();
                  URL.revokeObjectURL(url);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Export failed');
                }
              }}
            >
              Download OpenSLO export
            </button>
          ) : null}
        </div>
        {!hist ? (
          <p className="mt-2 text-sm text-slate-500">
            Run after observations are loaded. Merchant IDs come from GET /api/v1/merchants
            {merchantIds.length ? ` (${merchantIds.join(', ')})` : ''}.
          </p>
        ) : null}
      </Panel>

      {hist ? (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
            <MetricTile
              label="Eval status"
              value={hist.evaluationStatus ?? '—'}
            />
            <MetricTile
              label="Coverage"
              value={
                coverageR8?.coveragePercent != null
                  ? `${coverageR8.coveragePercent.toFixed(1)}%`
                  : '—'
              }
            />
            <MetricTile
              label="Counter resets"
              value={String(hist.counters?.resetCount ?? 0)}
            />
            <MetricTile
              label="Latency SLI"
              value={latency?.sli == null ? '—' : formatPercent(latency.sli)}
            />
            <MetricTile
              label="p95 latency"
              value={latency?.p95Ms != null ? `${Math.round(latency.p95Ms)} ms` : '—'}
            />
            <MetricTile
              label="Occurrences SLI"
              value={
                hist.occurrences?.sli == null ? '—' : formatPercent(hist.occurrences.sli)
              }
            />
          </div>

          {coverageR8?.gaps?.length ? (
            <div className="mb-4">
              <StatePanel
                variant="degraded"
                message={`Scrape gaps: ${coverageR8.gaps.length} gap(s); missing ${coverageR8.missingSampleCount} of ${coverageR8.expectedSampleCount} minute samples. Gaps are not charted as zero traffic.`}
              />
            </div>
          ) : null}

          <div className="grid gap-4 xl:grid-cols-2 mb-4">
            <Panel title="Four burn-rate tiers (long vs short)">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1 pr-2">Tier</th>
                      <th className="py-1 pr-2">Long</th>
                      <th className="py-1 pr-2">Short</th>
                      <th className="py-1 pr-2">Thr</th>
                      <th className="py-1">Decision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {burnTiers.map((t) => (
                      <tr key={t.tier} className="border-b border-slate-100">
                        <td className="py-1 pr-2">T{t.tier}</td>
                        <td className="py-1 pr-2 font-mono text-xs">
                          {t.longWindow?.burnRate?.toFixed?.(3) ?? '—'}
                        </td>
                        <td className="py-1 pr-2 font-mono text-xs">
                          {t.shortWindow?.burnRate?.toFixed?.(3) ?? '—'}
                        </td>
                        <td className="py-1 pr-2">{t.threshold}x</td>
                        <td className="py-1">{t.decision}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel title="Latency monitor">
              <ul className="space-y-1 text-sm text-slate-700">
                <li>p50: {latency?.p50Ms != null ? `${Math.round(latency.p50Ms)} ms` : '—'}</li>
                <li>p95: {latency?.p95Ms != null ? `${Math.round(latency.p95Ms)} ms` : '—'}</li>
                <li>p99: {latency?.p99Ms != null ? `${Math.round(latency.p99Ms)} ms` : '—'}</li>
                <li>
                  Exceeding threshold:{' '}
                  {latency?.exceedingThresholdCount != null
                    ? String(latency.exceedingThresholdCount)
                    : '—'}
                </li>
                <li>
                  Latency burn:{' '}
                  {latency?.burnRate != null ? latency.burnRate.toFixed(3) : '—'}
                </li>
              </ul>
            </Panel>

            <Panel title="Occurrences vs Timeslices">
              <p className="text-sm text-slate-700">
                Occurrences SLI:{' '}
                {hist.occurrences?.sli == null ? '—' : formatPercent(hist.occurrences.sli)}
              </p>
              <p className="text-sm text-slate-700">
                Timeslices SLI:{' '}
                {hist.timeslices?.sli == null ? '—' : formatPercent(hist.timeslices.sli)}
              </p>
              <p className="mt-2 text-xs text-slate-500">
                {strategyComparison?.explanation ?? 'Run evaluation to compare strategies.'}
              </p>
              {hist.lowTraffic?.holdOrdinaryBurn ? (
                <div className="mt-2">
                  <StatePanel
                    variant="insufficient"
                    message={hist.lowTraffic.reason}
                  />
                </div>
              ) : null}
            </Panel>

            <Panel title="Firing alerts (R8)">
              {alertsQuery.isLoading ? (
                <StatePanel variant="loading" />
              ) : (
                <ul className="space-y-2 text-sm">
                  {(alertsQuery.data?.items ?? []).map((a) => (
                    <li key={a.id} className="rounded border border-amber-100 bg-amber-50 px-3 py-2">
                      <p className="font-medium">
                        {a.alertType} · {a.status}
                      </p>
                      <p className="text-slate-600">{a.reason}</p>
                    </li>
                  ))}
                  {(alertsQuery.data?.items ?? []).length === 0 ? (
                    <p className="text-slate-500">No firing alerts.</p>
                  ) : null}
                </ul>
              )}
            </Panel>

            <Panel
              className="xl:col-span-2"
              title="Merchant reliability"
              description="Highlights unhealthy merchants even when aggregate looks healthy"
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1 pr-2">Merchant</th>
                      <th className="py-1 pr-2">Eligible</th>
                      <th className="py-1 pr-2">Failed</th>
                      <th className="py-1 pr-2">Avail SLI</th>
                      <th className="py-1 pr-2">Latency SLI</th>
                      <th className="py-1 pr-2">Status</th>
                      <th className="py-1">Routes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {merchantRows.map((m) => (
                      <tr
                        key={m.merchantId}
                        className={
                          m.status === 'BREACHED'
                            ? 'border-b border-red-100 bg-red-50'
                            : 'border-b border-slate-100'
                        }
                      >
                        <td className="py-1 pr-2 font-mono">{m.merchantId}</td>
                        <td className="py-1 pr-2">{m.eligibleCount}</td>
                        <td className="py-1 pr-2">{m.failureCount}</td>
                        <td className="py-1 pr-2">
                          {m.availabilitySli == null ? '—' : formatPercent(m.availabilitySli)}
                        </td>
                        <td className="py-1 pr-2">
                          {m.latencySli == null ? '—' : formatPercent(m.latencySli)}
                        </td>
                        <td className="py-1 pr-2">{m.status}</td>
                        <td className="py-1 text-xs">{(m.affectedRoutes ?? []).join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                Aggregate (request-weighted): eligible {hist.merchants?.aggregate?.eligibleCount ?? '—'}{' '}
                · SLI{' '}
                {hist.merchants?.aggregate?.availabilitySli == null
                  ? '—'
                  : formatPercent(hist.merchants.aggregate.availabilitySli)}
                {' · '}
                Merchants catalog: {(merchantsQuery.data?.items ?? []).map((m) => m.id).join(', ') || '—'}
              </p>
            </Panel>
          </div>
        </>
      ) : null}
    </div>
  );
}
