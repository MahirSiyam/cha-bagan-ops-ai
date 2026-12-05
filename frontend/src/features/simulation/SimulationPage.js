import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';

const SCENARIOS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

export function SimulationPage() {
  return (
    <RequireAuth>
      <SimulationBody />
    </RequireAuth>
  );
}

function SimulationBody() {
  const { token } = useOperator();
  const [scenarioCode, setScenarioCode] = useState('A');
  const [serviceId, setServiceId] = useState('payments-api');
  const [result, setResult] = useState(/** @type {any} */ (null));
  const [error, setError] = useState(/** @type {string|null} */ (null));

  const replay = useMutation({
    mutationFn: () =>
      opsApi.replayFixture(token, {
        scenarioCode,
        serviceId: serviceId || undefined,
      }),
    onSuccess: (data) => {
      setResult(data);
      setError(null);
    },
    onError: (err) => {
      setError(err.message);
      setResult(null);
    },
  });

  const runId = result?.runId ?? result?.scenarioRun?.runId ?? result?.scenarioRun?.id;
  const detected = result?.incidents ?? result?.detectedIncidents ?? [];

  return (
    <div>
      <PageHeader
        title="Simulation Lab"
        description="Replay official scenarios A–H through Express telemetry adapters. Outputs are engine results only — never invented."
      />

      <Panel className="mb-4" title="Scenario selection">
        <div className="flex flex-wrap gap-2">
          {SCENARIOS.map((code) => (
            <button
              key={code}
              type="button"
              className={`rounded border px-3 py-2 text-sm font-medium ${
                scenarioCode === code
                  ? 'border-0 bg-[#c6f13a] text-ops-ink'
                  : 'border-slate-300 bg-white'
              }`}
              onClick={() => setScenarioCode(code)}
            >
              Scenario {code}
            </button>
          ))}
        </div>
        <label className="mt-4 block text-sm">
          <span className="ops-label">Service override (optional)</span>
          <input
            className="ops-input mt-1"
            value={serviceId}
            onChange={(e) => setServiceId(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="ops-btn-primary mt-3"
          disabled={replay.isPending}
          onClick={() => replay.mutate()}
        >
          {replay.isPending ? 'Replaying…' : 'Replay scenario'}
        </button>
      </Panel>

      {error ? <StatePanel variant="error" message={error} /> : null}

      {replay.isPending ? <StatePanel variant="loading" title="Simulation in progress" /> : null}

      {result ? (
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          <Panel title="Simulation progress / run">
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="ops-label">Scenario</dt>
                <dd className="font-medium">{scenarioCode}</dd>
              </div>
              <div>
                <dt className="ops-label">Run ID</dt>
                <dd className="font-mono text-xs">{runId ?? '—'}</dd>
              </div>
              <div>
                <dt className="ops-label">Status</dt>
                <dd>{result.status ?? result.scenarioRun?.status ?? 'completed'}</dd>
              </div>
            </dl>
            {runId ? (
              <Link
                className="mt-3 inline-block text-sm font-semibold text-ops-ink underline decoration-[#c6f13a] underline-offset-2"
                to={`/evidence?runId=${encodeURIComponent(runId)}`}
              >
                Open evidence explorer
              </Link>
            ) : null}
          </Panel>

          <Panel title="Detected incidents">
            {detected.length === 0 ? (
              <p className="text-sm text-slate-500">
                {result?.detection
                  ? 'Detection ran right after ingestion: no anomaly found (errors may be excluded canary / mesh-local traffic).'
                  : 'Detection did not run for this replay.'}
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {detected.map((inc) => (
                  <li key={inc.id}>
                    <Link className="font-semibold text-ops-ink underline decoration-[#c6f13a] underline-offset-2" to={`/incidents/${inc.id}`}>
                      {inc.summary || inc.id}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Actual engine outputs" className="xl:col-span-2">
            <pre className="max-h-96 overflow-auto rounded bg-slate-50 p-3 text-xs">
              {JSON.stringify(result, null, 2)}
            </pre>
          </Panel>
        </div>
      ) : null}
    </div>
  );
}
