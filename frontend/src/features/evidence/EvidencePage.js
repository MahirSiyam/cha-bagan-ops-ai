import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';

const KINDS = [
  { id: '', label: 'All' },
  { id: 'METRICS', label: 'Metrics' },
  { id: 'LOGS', label: 'Logs' },
  { id: 'TRACES', label: 'Traces' },
  { id: 'GIT', label: 'Git commits' },
  { id: 'AUDIT', label: 'Audit records' },
  { id: 'DEPLOYMENT', label: 'Deployments' },
  { id: 'CONTROLLER', label: 'Controller state' },
];

export function EvidencePage() {
  return (
    <RequireAuth>
      <EvidenceBody />
    </RequireAuth>
  );
}

function EvidenceBody() {
  const { token } = useOperator();
  const [searchParams] = useSearchParams();
  const [runId, setRunId] = useState('');
  const [kind, setKind] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [submittedRunId, setSubmittedRunId] = useState('');

  useEffect(() => {
    const fromQuery = searchParams.get('runId');
    if (fromQuery) {
      setRunId(fromQuery);
      setSubmittedRunId(fromQuery);
    }
  }, [searchParams]);

  const evidenceQuery = useQuery({
    queryKey: ['evidence', submittedRunId, kind, serviceId, token],
    enabled: Boolean(token) && Boolean(submittedRunId),
    queryFn: () =>
      opsApi.retrieveEvidence(token, submittedRunId, {
        kind: kind || undefined,
        serviceId: serviceId || undefined,
      }),
  });

  return (
    <div>
      <PageHeader
        title="Evidence Explorer"
        description="Metrics, logs, traces, git, audit, deployment, and controller evidence for a scenario run."
      />

      <Panel className="mb-4" title="Query">
        <div className="grid gap-3 md:grid-cols-4">
          <label className="text-sm md:col-span-2">
            <span className="ops-label">Run ID</span>
            <input
              className="ops-input mt-1 font-mono"
              value={runId}
              onChange={(e) => setRunId(e.target.value)}
              placeholder="UUID from simulation / incident"
            />
          </label>
          <label className="text-sm">
            <span className="ops-label">Kind</span>
            <select className="ops-input mt-1" value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map((k) => (
                <option key={k.id || 'all'} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="ops-label">Service</span>
            <input
              className="ops-input mt-1"
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              placeholder="optional"
            />
          </label>
        </div>
        <button
          type="button"
          className="ops-btn-primary mt-3"
          onClick={() => setSubmittedRunId(runId.trim())}
          disabled={!runId.trim()}
        >
          Load evidence
        </button>
      </Panel>

      {!submittedRunId ? (
        <StatePanel variant="empty" message="Enter a run ID to retrieve evidence." />
      ) : evidenceQuery.isLoading ? (
        <StatePanel variant="loading" />
      ) : evidenceQuery.isError ? (
        <StatePanel variant="error" message={evidenceQuery.error.message} />
      ) : (
        <Panel title="Evidence records">
          {(evidenceQuery.data?.evidence ?? evidenceQuery.data?.records ?? []).length === 0 ? (
            <StatePanel variant="empty" message="No evidence returned for this query." />
          ) : (
            <div className="overflow-x-auto">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th>Kind</th>
                    <th>Service</th>
                    <th>Summary</th>
                    <th>Observed</th>
                  </tr>
                </thead>
                <tbody>
                  {(evidenceQuery.data?.evidence ?? evidenceQuery.data?.records ?? []).map(
                    (row, idx) => (
                      <tr key={row.id ?? idx}>
                        <td className="text-xs font-medium">{row.kind ?? row.type ?? '—'}</td>
                        <td className="font-mono text-xs">{row.serviceId ?? '—'}</td>
                        <td className="max-w-md truncate text-sm">
                          {row.summary ?? row.note ?? JSON.stringify(row.payload ?? row).slice(0, 120)}
                        </td>
                        <td className="whitespace-nowrap text-xs text-slate-500">
                          {row.observedAt ?? row.createdAt ?? '—'}
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          )}
          {evidenceQuery.data?.observations ? (
            <p className="mt-3 text-xs text-slate-500">
              Observations included: {evidenceQuery.data.observations.length}
            </p>
          ) : null}
        </Panel>
      )}
    </div>
  );
}
