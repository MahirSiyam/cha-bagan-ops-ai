import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { SeverityBadge, StatusBadge } from '../../components/ui/Badge.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { LiveMonitoringPanel } from './LiveMonitoringPanel.js';
import { useIncidents } from '../../hooks/useIncidents.js';
import { formatTimestamp } from '../../lib/status.js';

const CATEGORIES = [
  { id: 'USER_SIDE_ERROR', label: 'User-side errors' },
  { id: 'INTERNAL_SYSTEM_ERROR', label: 'Internal system errors' },
  { id: 'MESH_EVENT', label: 'Mesh events' },
  { id: 'UNKNOWN', label: 'Unknown errors' },
];

export function MonitoringPage() {
  return (
    <RequireAuth>
      <MonitoringBody />
    </RequireAuth>
  );
}

function MonitoringBody() {
  const [category, setCategory] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 15;
  const query = useIncidents({ pollMs: 20_000 });

  const filtered = useMemo(() => {
    let rows = query.data?.incidents ?? [];
    if (category) {
      rows = rows.filter((r) => String(r.category ?? '').toUpperCase().includes(category));
    }
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          String(r.summary ?? '').toLowerCase().includes(needle) ||
          String(r.serviceId ?? '').toLowerCase().includes(needle),
      );
    }
    return rows;
  }, [query.data, category, q]);

  const counts = CATEGORIES.map((c) => ({
    ...c,
    count: (query.data?.incidents ?? []).filter((r) =>
      String(r.category ?? '').toUpperCase().includes(c.id),
    ).length,
  }));

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const rows = filtered.slice(page * pageSize, page * pageSize + pageSize);

  return (
    <div>
      <PageHeader
        title="Error Monitoring"
        description="Categorized incident streams with search, filters, and pagination. Categories come from recorded incident data."
      />

      <LiveMonitoringPanel />

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {counts.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`ops-panel px-4 py-3 text-left shadow-panel ${
              category === c.id ? 'ring-2 ring-[#c6f13a]' : ''
            }`}
            onClick={() => {
              setCategory((prev) => (prev === c.id ? '' : c.id));
              setPage(0);
            }}
          >
            <p className="ops-label">{c.label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{c.count}</p>
          </button>
        ))}
      </div>

      <Panel className="mb-4">
        <label className="block text-sm">
          <span className="ops-label">Search</span>
          <input
            className="ops-input mt-1"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            placeholder="Filter summary or service"
          />
        </label>
      </Panel>

      {query.isLoading ? <StatePanel variant="loading" /> : null}
      {query.isError ? <StatePanel variant="error" message={query.error.message} /> : null}

      {!query.isLoading && !query.isError ? (
        <Panel title="Matching incidents">
          {rows.length === 0 ? (
            <StatePanel variant="empty" />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Incident</th>
                      <th>Category</th>
                      <th>Severity</th>
                      <th>Status</th>
                      <th>Detected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <Link className="font-semibold text-ops-ink underline decoration-[#c6f13a]/60 underline-offset-2" to={`/incidents/${row.id}`}>
                            {row.summary || row.id}
                          </Link>
                        </td>
                        <td className="text-xs">{row.category ?? '—'}</td>
                        <td>
                          <SeverityBadge severity={row.severity} />
                        </td>
                        <td>
                          <StatusBadge status={row.status} />
                        </td>
                        <td className="text-xs text-slate-500">{formatTimestamp(row.detectedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex justify-between text-sm">
                <span className="text-slate-500">
                  Page {page + 1}/{pageCount}
                </span>
                <div className="flex gap-2">
                  <button type="button" className="ops-btn" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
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
