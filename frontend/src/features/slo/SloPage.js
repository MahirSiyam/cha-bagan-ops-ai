import { useMemo, useState } from 'react';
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
  const [lastEval, setLastEval] = useState(/** @type {any} */ (null));
  const [lastBurn, setLastBurn] = useState(/** @type {any} */ (null));
  const [lastBudget, setLastBudget] = useState(/** @type {any} */ (null));
  const [error, setError] = useState(/** @type {string|null} */ (null));

  const configsQuery = useQuery({
    queryKey: ['directory', 'slo', token, serviceId],
    enabled: Boolean(token),
    queryFn: () => opsApi.sloConfigs(token, serviceId),
  });

  const updateMutation = useMutation({
    mutationFn: (body) => opsApi.updateSloConfig(token, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['directory', 'slo'] }),
  });

  const burnChart = useMemo(() => {
    const tiers = lastBurn?.tiers ?? lastBurn?.evaluation?.tiers ?? [];
    if (!Array.isArray(tiers) || tiers.length === 0) return [];
    return tiers.map((t, idx) => ({
      name: t.tier != null ? `T${t.tier}` : `W${idx + 1}`,
      burn: Number(t.burnRate ?? t.value ?? 0),
      threshold: Number(t.threshold ?? 0),
    }));
  }, [lastBurn]);

  async function runSli() {
    setError(null);
    try {
      const now = new Date();
      const windowEnd = now.toISOString();
      const windowStart = new Date(now.getTime() - 3600_000).toISOString();
      const result = await opsApi.evaluateSli(token, {
        runId: crypto.randomUUID(),
        sloConfigId: configsQuery.data?.configs?.[0]?.id ?? crypto.randomUUID(),
        serviceId,
        windowStart,
        windowEnd,
        objective: Number(objective),
        exclusionRules: [
          'ACTIVE_CANARY',
          'MESH_LOCAL_REJECTION',
          'DUPLICATE_RETRY',
          'OFF_EDGE_PATH',
        ],
        observations: [],
        persist: false,
      });
      setLastEval(result);
      if (result?.result?.coverage === 'NO_DATA' || result?.coverage === 'NO_DATA') {
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'SLI evaluation failed');
    }
  }

  async function runBurn() {
    setError(null);
    try {
      const result = await opsApi.evaluateBurnRate(token, {
        runId: crypto.randomUUID(),
        sloConfigId: configsQuery.data?.configs?.[0]?.id ?? crypto.randomUUID(),
        serviceId,
        objective: Number(objective),
        persist: false,
        ...(lastEval?.result ?? lastEval ?? {}),
      });
      setLastBurn(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Burn-rate evaluation failed');
    }
  }

  async function runBudget() {
    setError(null);
    try {
      const result = await opsApi.errorBudget(token, {
        runId: crypto.randomUUID(),
        sloConfigId: configsQuery.data?.configs?.[0]?.id ?? crypto.randomUUID(),
        serviceId,
        objective: Number(objective),
        persist: false,
      });
      setLastBudget(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Budget calculation failed');
    }
  }

  const sliValue =
    lastEval?.result?.sli ?? lastEval?.sli ?? lastEval?.userVisibleSli ?? null;
  const rawError =
    lastEval?.result?.rawErrorRate ?? lastEval?.rawErrorRate ?? null;
  const filteredError =
    lastEval?.result?.filteredErrorRate ?? lastEval?.filteredErrorRate ?? null;
  const coverage = lastEval?.result?.coverage ?? lastEval?.coverage ?? null;

  return (
    <div>
      <PageHeader
        title="SLO & Error Budget"
        description="SLI/SLO, burn rates, remaining budget, exclusions, and authorized configuration edits. Charts render only from API evaluation results."
      />

      <Panel className="mb-4" title="Evaluation inputs">
        <div className="grid gap-3 md:grid-cols-3">
          <label className="text-sm">
            <span className="ops-label">Service</span>
            <input className="ops-input mt-1" value={serviceId} onChange={(e) => setServiceId(e.target.value)} />
          </label>
          <label className="text-sm">
            <span className="ops-label">Objective</span>
            <input className="ops-input mt-1" value={objective} onChange={(e) => setObjective(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <button type="button" className="ops-btn-primary" onClick={runSli}>
              Evaluate SLI
            </button>
            <button type="button" className="ops-btn" onClick={runBurn}>
              Burn rate
            </button>
            <button type="button" className="ops-btn" onClick={runBudget}>
              Error budget
            </button>
          </div>
        </div>
      </Panel>

      {error ? <div className="mb-4"><StatePanel variant="error" message={error} /></div> : null}
      {coverage === 'NO_DATA' ? (
        <div className="mb-4">
          <StatePanel
            variant="insufficient"
            message="No eligible observations for this window — values are not fabricated."
          />
        </div>
      ) : null}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile label="SLI" value={sliValue == null ? '—' : formatPercent(sliValue)} />
        <MetricTile label="Raw error rate" value={rawError == null ? '—' : formatPercent(rawError)} />
        <MetricTile
          label="Filtered error rate"
          value={filteredError == null ? '—' : formatPercent(filteredError)}
        />
        <MetricTile
          label="Remaining budget"
          value={
            lastBudget?.remainingFraction == null && lastBudget?.result?.remainingFraction == null
              ? '—'
              : formatPercent(
                  lastBudget?.remainingFraction ?? lastBudget?.result?.remainingFraction,
                )
          }
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Multi-window burn-rate chart">
          {burnChart.length === 0 ? (
            <StatePanel variant="empty" message="Run burn-rate evaluation to populate chart series." />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={burnChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="burn" name="Burn" stroke="#0f766e" strokeWidth={2} dot />
                  <Line type="monotone" dataKey="threshold" name="Threshold" stroke="#ca8a04" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel title="Exclusion breakdown / counterfactual">
          <pre className="max-h-64 overflow-auto rounded bg-slate-50 p-3 text-xs">
            {JSON.stringify(
              {
                exclusions: lastEval?.result?.exclusions ?? lastEval?.exclusions ?? null,
                counterfactual: lastEval?.result?.counterfactual ?? lastEval?.counterfactual ?? null,
                canary: lastEval?.result?.canary ?? null,
                rateLimitShed: lastEval?.result?.rateLimitShedRate ?? null,
              },
              null,
              2,
            )}
          </pre>
        </Panel>

        <Panel title="Active SLO configuration" description="From directory API">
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
                  <p className="text-slate-600">Objective {cfg.objective}</p>
                </li>
              ))}
              {(configsQuery.data?.configs ?? []).length === 0 ? (
                <p className="text-slate-500">No active configs returned.</p>
              ) : null}
            </ul>
          )}
        </Panel>

        <Panel title="Edit SLO policy" description="Requires UPDATE_SLO_CONFIGURATION">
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
            <p className="mt-2 text-sm text-teal-800">Configuration updated.</p>
          ) : null}
        </Panel>
      </div>
    </div>
  );
}
