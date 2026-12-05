import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useActiveIncidents, useIncidentHistory } from '../../hooks/useIncidents.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';
import { StatusBadge } from '../../components/ui/Badge.js';

const LADDER = [
  'RETRY_BACKOFF',
  'RESTART',
  'ROLL_BACK',
  'QUARANTINE',
  'TRAFFIC_SHIFT',
  'SCALE',
  'ESCALATE',
];

export function RemediationPage() {
  return (
    <RequireAuth>
      <RemediationBody />
    </RequireAuth>
  );
}

function RemediationBody() {
  const { token, can } = useOperator();
  const active = useActiveIncidents(20_000);
  const [incidentId, setIncidentId] = useState('');
  const history = useIncidentHistory(incidentId || undefined);
  const [actionId, setActionId] = useState('');
  const [digest, setDigest] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [safetyOut, setSafetyOut] = useState(null);
  const [execOut, setExecOut] = useState(null);
  const [error, setError] = useState(/** @type {string|null} */ (null));

  const safety = useMutation({
    mutationFn: () =>
      opsApi.evaluateSafety(token, {
        actionId,
        operatorAuthorized: can('EXECUTE_REMEDIATION') || can('APPROVE_PLAN'),
      }),
    onSuccess: setSafetyOut,
    onError: (e) => setError(e.message),
  });

  const execute = useMutation({
    mutationFn: () =>
      opsApi.execute(token, {
        incidentId,
        actionId,
        expectedDigest: digest,
        idempotencyKey: idempotencyKey || crypto.randomUUID(),
      }),
    onSuccess: (data) => {
      setExecOut(data);
      history.refetch();
    },
    onError: (e) => setError(e.message),
  });

  const replay = useMutation({
    mutationFn: () =>
      opsApi.replayAction(token, {
        incidentId,
        idempotencyKey,
        actionDigest: digest,
      }),
    onSuccess: setExecOut,
    onError: (e) => setError(e.message),
  });

  return (
    <div>
      <PageHeader
        title="Remediation Center"
        description="Recovery ladder, safety classifications, guard decisions, execution results, and duplicate replay records. Safety decisions are computed only by the backend."
      />

      <div className="grid gap-4 xl:grid-cols-[1fr_1.2fr]">
        <Panel title="Ordered recovery ladder" description="Canonical ladder order (planning engine)">
          <ol className="space-y-2">
            {LADDER.map((step, idx) => (
              <li key={step} className="flex items-center gap-3 text-sm">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-slate-100 text-xs font-semibold">
                  {idx + 1}
                </span>
                <span className="font-mono text-xs">{step}</span>
              </li>
            ))}
          </ol>
        </Panel>

        <Panel title="Active incidents" description="Select an incident to inspect plans/executions">
          {active.isLoading ? <StatePanel variant="loading" /> : null}
          {active.isError ? <StatePanel variant="error" message={active.error.message} /> : null}
          {!active.isLoading && !active.isError && active.incidents.length === 0 ? (
            <p className="text-sm text-slate-500">No active incidents.</p>
          ) : null}
          {!active.isLoading && !active.isError && active.incidents.length > 0 ? (
            <ul className="space-y-2 text-sm">
              {active.incidents.slice(0, 12).map((inc) => (
                <li key={inc.id}>
                  <button
                    type="button"
                    className={`w-full rounded border px-3 py-2 text-left ${
                      incidentId === inc.id ? 'border-transparent bg-[#c6f13a]/25' : 'border-slate-200'
                    }`}
                    onClick={() => setIncidentId(inc.id)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{inc.summary || inc.id}</span>
                      <StatusBadge status={inc.status} />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>
      </div>

      {error ? (
        <div className="mt-4">
          <StatePanel variant="error" message={error} />
        </div>
      ) : null}

      {incidentId ? (
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          <Panel
            title="Plans & actions"
            actions={
              <Link className="text-xs font-semibold text-ops-ink underline decoration-[#c6f13a] underline-offset-2" to={`/incidents/${incidentId}`}>
                Open incident
              </Link>
            }
          >
            {history.isLoading ? <StatePanel variant="loading" /> : null}
            {(history.data?.plans ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">No plans on this incident yet.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {history.data.plans.map((p) => (
                  <li key={p.id} className="rounded border border-slate-100 p-2">
                    <p className="font-medium">
                      v{p.version} · {p.status}
                    </p>
                    <p className="text-slate-600">{p.summary}</p>
                  </li>
                ))}
              </ul>
            )}
            {(history.data?.executions ?? []).length > 0 ? (
              <div className="mt-3 overflow-x-auto">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Execution</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.data.executions.map((ex) => (
                      <tr key={ex.id}>
                        <td className="font-mono text-[11px]">{ex.id}</td>
                        <td>{ex.status}</td>
                        <td className="font-mono text-[11px]">{ex.actionId}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </Panel>

          <Panel title="Safety / execute / replay">
            <div className="grid gap-2">
              <input
                className="ops-input"
                placeholder="Action ID"
                value={actionId}
                onChange={(e) => setActionId(e.target.value)}
              />
              <input
                className="ops-input"
                placeholder="Action digest"
                value={digest}
                onChange={(e) => setDigest(e.target.value)}
              />
              <input
                className="ops-input"
                placeholder="Idempotency key"
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="ops-btn"
                  disabled={!actionId || safety.isPending}
                  onClick={() => {
                    setError(null);
                    safety.mutate();
                  }}
                >
                  Evaluate safety
                </button>
                <button
                  type="button"
                  className="ops-btn-primary"
                  disabled={!can('EXECUTE_REMEDIATION') || execute.isPending}
                  onClick={() => {
                    setError(null);
                    execute.mutate();
                  }}
                >
                  Execute
                </button>
                <button
                  type="button"
                  className="ops-btn"
                  disabled={replay.isPending || !idempotencyKey}
                  onClick={() => {
                    setError(null);
                    replay.mutate();
                  }}
                >
                  Replay duplicate
                </button>
              </div>
            </div>
            {safetyOut ? (
              <pre className="mt-3 max-h-48 overflow-auto rounded bg-slate-50 p-2 text-xs">
                {JSON.stringify(safetyOut, null, 2)}
              </pre>
            ) : null}
            {execOut ? (
              <pre className="mt-3 max-h-48 overflow-auto rounded bg-slate-50 p-2 text-xs">
                {JSON.stringify(execOut, null, 2)}
              </pre>
            ) : null}
          </Panel>
        </div>
      ) : null}
    </div>
  );
}
