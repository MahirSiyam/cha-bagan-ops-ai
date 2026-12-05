import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { SeverityBadge, StatusBadge } from '../../components/ui/Badge.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useIncidents } from '../../hooks/useIncidents.js';
import { INCIDENT_STATUSES, formatTimestamp } from '../../lib/status.js';

export function IncidentsPage() {
  return (
    <RequireAuth>
      <IncidentsBody />
    </RequireAuth>
  );
}

function IncidentsBody() {
  const [status, setStatus] = useState('');
  const [severity, setSeverity] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 20;

  const query = useIncidents({
    status: status || undefined,
    serviceId: serviceId || undefined,
    pollMs: 20_000,
  });

  const filtered = useMemo(() => {
    let rows = query.data?.incidents ?? [];
    if (severity) rows = rows.filter((r) => r.severity === severity);
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          String(r.summary ?? '').toLowerCase().includes(needle) ||
          String(r.id).toLowerCase().includes(needle) ||
          String(r.serviceId ?? '').toLowerCase().includes(needle) ||
          String(r.category ?? '').toLowerCase().includes(needle),
      );
    }
    return rows;
  }, [query.data, severity, q]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageRows = filtered.slice(page * pageSize, page * pageSize + pageSize);

  return (
    <div>
      <PageHeader
        title="Incidents"
        description="Filter by severity and lifecycle status. Data is loaded from Express incident APIs."
      />

      <Panel className="mb-4">
        <div className="grid gap-3 md:grid-cols-4">
          <label className="block text-sm">
            <span className="ops-label">Search</span>
            <input
              className="ops-input mt-1"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(0);
              }}
              placeholder="Summary, id, service…"
            />
          </label>
          <label className="block text-sm">
            <span className="ops-label">Status</span>
            <select
              className="ops-input mt-1"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All</option>
              {INCIDENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="ops-label">Severity</span>
            <select
              className="ops-input mt-1"
              value={severity}
              onChange={(e) => {
                setSeverity(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All</option>
              <option value="SEV-1">SEV-1</option>
              <option value="SEV-2">SEV-2</option>
              <option value="SEV-3">SEV-3</option>
              <option value="UNATTRIBUTED">UNATTRIBUTED</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="ops-label">Service ID</span>
            <input
              className="ops-input mt-1"
              value={serviceId}
              onChange={(e) => {
                setServiceId(e.target.value);
                setPage(0);
              }}
              placeholder="payments-api"
            />
          </label>
        </div>
      </Panel>

      {query.isLoading ? <StatePanel variant="loading" /> : null}
      {query.isError ? (
        <StatePanel variant="error" message={query.error.message} />
      ) : null}

      {!query.isLoading && !query.isError ? (
        <Panel
          title={`${filtered.length} incident${filtered.length === 1 ? '' : 's'}`}
          description={
            query.data?.readableWhenMonitoredServiceDown
              ? 'Readable when monitored services are down'
              : undefined
          }
        >
          {pageRows.length === 0 ? (
            <StatePanel variant="empty" />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Summary</th>
                      <th>Severity</th>
                      <th>Status</th>
                      <th>Decision</th>
                      <th>Service</th>
                      <th>Category</th>
                      <th>Detected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <Link
                            className="font-medium font-semibold text-ops-ink underline decoration-[#c6f13a]/60 underline-offset-2"
                            to={`/incidents/${row.id}`}
                          >
                            {row.summary || row.id}
                          </Link>
                        </td>
                        <td>
                          <SeverityBadge severity={row.severity} />
                        </td>
                        <td>
                          <StatusBadge status={row.status} />
                        </td>
                        <td className="text-xs">{row.decisionStatus ?? '—'}</td>
                        <td className="font-mono text-xs">{row.serviceId}</td>
                        <td className="text-xs">{row.category ?? '—'}</td>
                        <td className="whitespace-nowrap text-xs text-slate-500">
                          {formatTimestamp(row.detectedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex items-center justify-between text-sm">
                <p className="text-slate-500">
                  Page {page + 1} / {pageCount}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="ops-btn"
                    disabled={page === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="ops-btn"
                    disabled={page + 1 >= pageCount}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </Panel>
      ) : null}
    </div>
  );
}
