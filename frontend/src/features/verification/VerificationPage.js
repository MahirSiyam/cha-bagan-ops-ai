import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useIncidents, useIncidentHistory, useIncidentMutations } from '../../hooks/useIncidents.js';
import { useOperator } from '../../hooks/useOperator.js';
import { StatusBadge } from '../../components/ui/Badge.js';
import { formatTimestamp } from '../../lib/status.js';

export function VerificationPage() {
  return (
    <RequireAuth>
      <VerificationBody />
    </RequireAuth>
  );
}

function VerificationBody() {
  const { can } = useOperator();
  const list = useIncidents({ status: 'VERIFYING', pollMs: 15_000 });
  const verifying = list.data?.incidents ?? [];
  const [incidentId, setIncidentId] = useState('');
  const history = useIncidentHistory(incidentId || undefined);
  const mutations = useIncidentMutations(incidentId);
  const [closeForm, setCloseForm] = useState({
    rationale: '',
    budgetConsumedFailures: '0',
    budgetBasis: 'MEASURED',
  });
  const [message, setMessage] = useState(/** @type {string|null} */ (null));
  const [error, setError] = useState(/** @type {string|null} */ (null));

  const verifications = history.data?.verifications ?? [];
  const latest = [...verifications].sort((a, b) =>
    String(b.verifiedAt).localeCompare(String(a.verifiedAt)),
  )[0];

  return (
    <div>
      <PageHeader
        title="Recovery Verification"
        description="Before/after indicators, cause removed versus symptom resolved, budget consumption, and human closure."
      />

      <div className="grid gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Panel title="VERIFYING queue">
          {list.isLoading ? <StatePanel variant="loading" /> : null}
          {list.isError ? <StatePanel variant="error" message={list.error.message} /> : null}
          {!list.isLoading && !list.isError && verifying.length === 0 ? (
            <p className="text-sm text-slate-500">No incidents in VERIFYING.</p>
          ) : null}
          {!list.isLoading && !list.isError && verifying.length > 0 ? (
            <ul className="space-y-2">
              {verifying.map((inc) => (
                <li key={inc.id}>
                  <button
                    type="button"
                    className={`w-full rounded border px-3 py-2 text-left text-sm ${
                      incidentId === inc.id ? 'border-transparent bg-[#c6f13a]/25' : 'border-slate-200'
                    }`}
                    onClick={() => setIncidentId(inc.id)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span>{inc.summary || inc.id}</span>
                      <StatusBadge status={inc.status} />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>

        <Panel
          title="Verification detail"
          actions={
            incidentId ? (
              <Link className="text-xs font-semibold text-ops-ink underline decoration-[#c6f13a] underline-offset-2" to={`/incidents/${incidentId}`}>
                Full incident
              </Link>
            ) : null
          }
        >
          {!incidentId ? (
            <StatePanel variant="empty" message="Select a VERIFYING incident." />
          ) : history.isLoading ? (
            <StatePanel variant="loading" />
          ) : history.isError ? (
            <StatePanel variant="error" message={history.error.message} />
          ) : (
            <div className="space-y-4">
              <button
                type="button"
                className="ops-btn"
                disabled={mutations.verify.isPending}
                onClick={async () => {
                  setError(null);
                  setMessage(null);
                  try {
                    const result = await mutations.verify.mutateAsync({});
                    setMessage(`Verification result: ${result.result}`);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Verify failed');
                  }
                }}
              >
                Run verify recovery
              </button>

              {latest ? (
                <dl className="grid gap-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="ops-label">Result</dt>
                    <dd className="font-semibold">{latest.result}</dd>
                  </div>
                  <div>
                    <dt className="ops-label">Verified at</dt>
                    <dd>{formatTimestamp(latest.verifiedAt)}</dd>
                  </div>
                  <div>
                    <dt className="ops-label">Cause removed</dt>
                    <dd>{String(latest.causeRemoved)}</dd>
                  </div>
                  <div>
                    <dt className="ops-label">Symptom resolved</dt>
                    <dd>{String(latest.symptomResolved)}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="ops-label">Reason</dt>
                    <dd>{latest.reason}</dd>
                  </div>
                  {latest.result === 'INSUFFICIENT_DATA' ? (
                    <div className="sm:col-span-2">
                      <StatePanel variant="insufficient" />
                    </div>
                  ) : null}
                </dl>
              ) : (
                <p className="text-sm text-slate-500">No verification records yet.</p>
              )}

              <div className="border-t border-slate-100 pt-3">
                <p className="mb-2 text-sm font-semibold">Human closure</p>
                <div className="grid gap-2">
                  <textarea
                    className="ops-input"
                    rows={2}
                    placeholder="Closure rationale"
                    value={closeForm.rationale}
                    onChange={(e) => setCloseForm((f) => ({ ...f, rationale: e.target.value }))}
                  />
                  <input
                    className="ops-input"
                    type="number"
                    min="0"
                    value={closeForm.budgetConsumedFailures}
                    onChange={(e) =>
                      setCloseForm((f) => ({ ...f, budgetConsumedFailures: e.target.value }))
                    }
                    placeholder="Incident budget consumption (failures)"
                  />
                  <select
                    className="ops-input"
                    value={closeForm.budgetBasis}
                    onChange={(e) => setCloseForm((f) => ({ ...f, budgetBasis: e.target.value }))}
                  >
                    <option value="MEASURED">MEASURED</option>
                    <option value="ESTIMATED">ESTIMATED</option>
                    <option value="NOT_APPLICABLE">NOT_APPLICABLE</option>
                  </select>
                  <button
                    type="button"
                    className="ops-btn-primary"
                    disabled={!can('CLOSE_INCIDENT') || mutations.close.isPending || !latest}
                    onClick={async () => {
                      setError(null);
                      setMessage(null);
                      try {
                        await mutations.close.mutateAsync({
                          verificationId: latest.id,
                          rationale: closeForm.rationale,
                          budgetConsumedFailures: Number(closeForm.budgetConsumedFailures),
                          budgetBasis: closeForm.budgetBasis,
                        });
                        setMessage('Incident closed.');
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Close failed');
                      }
                    }}
                  >
                    Confirm closure
                  </button>
                </div>
              </div>

              {message ? <p className="text-sm font-semibold text-ops-ink">{message}</p> : null}
              {error ? <p className="text-sm text-red-700">{error}</p> : null}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
