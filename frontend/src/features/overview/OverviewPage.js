import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { MetricTile } from '../../components/ui/MetricTile.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { SeverityBadge, StatusBadge } from '../../components/ui/Badge.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { LiveMonitoringPanel } from '../monitoring/LiveMonitoringPanel.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';
import { ACTIVE_STATUSES, formatTimestamp } from '../../lib/status.js';

export function OverviewPage() {
  return (
    <RequireAuth>
      <OverviewBody />
    </RequireAuth>
  );
}

function OverviewBody() {
  const { token } = useOperator();

  const overviewQuery = useQuery({
    queryKey: ['overview', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.overview(token),
    refetchInterval: 15_000,
  });

  const healthQuery = useQuery({
    queryKey: ['health', 'ready'],
    queryFn: () => opsApi.healthReady(),
    refetchInterval: 30_000,
    retry: 0,
  });

  if (overviewQuery.isLoading) {
    return <StatePanel variant="loading" />;
  }

  if (overviewQuery.isError) {
    return (
      <StatePanel
        variant="error"
        message={overviewQuery.error.message}
        action={
          <button type="button" className="ops-btn" onClick={() => overviewQuery.refetch()}>
            Retry
          </button>
        }
      />
    );
  }

  const data = overviewQuery.data;
  const incidents = data?.incidents ?? [];
  const active = incidents.filter((i) => ACTIVE_STATUSES.includes(i.status));
  const pendingApproval = incidents.filter((i) => i.status === 'AWAITING_APPROVAL');
  const recent = [...incidents]
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 8);

  const dbDown = data?.health?.database === 'down';
  const platformTone =
    healthQuery.isError || data?.health?.readiness === 'not_ready' ? 'warn' : 'ok';

  return (
    <div>
      <PageHeader
        title="Overview"
        description="System health, active incidents, approvals, and platform availability. Metrics are API-sourced only."
      />

      {dbDown ? (
        <div className="mb-4">
          <StatePanel
            variant="degraded"
            title="Database degraded"
            message={data?.health?.databaseDetail ?? 'Operational catalog may be limited.'}
          />
        </div>
      ) : null}

      <LiveMonitoringPanel />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile label="Active incidents" value={active.length} tone={active.length ? 'warn' : 'ok'} />
        <MetricTile
          label="Pending approvals"
          value={pendingApproval.length}
          tone={pendingApproval.length ? 'warn' : 'default'}
        />
        <MetricTile
          label="Services catalogued"
          value={(data?.services ?? []).length}
          hint="From directory API"
        />
        <MetricTile
          label="Platform readiness"
          value={data?.health?.readiness ?? '—'}
          tone={platformTone}
          hint={data?.health?.database === 'up' ? 'API readable' : 'History remains readable'}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel
          title="Active incidents"
          description="Bounded polling every 15s while this view is open."
          actions={
            <Link className="text-xs font-medium text-teal-800 hover:underline" to="/incidents">
              View all
            </Link>
          }
        >
          {active.length === 0 ? (
            <p className="text-sm text-slate-500">No active incidents.</p>
          ) : (
            <IncidentTable rows={active.slice(0, 10)} />
          )}
        </Panel>

        <Panel title="Pending approvals" description="Incidents awaiting human approval.">
          {pendingApproval.length === 0 ? (
            <p className="text-sm text-slate-500">No pending approvals.</p>
          ) : (
            <IncidentTable rows={pendingApproval} />
          )}
        </Panel>

        <Panel
          title="Recent incidents"
          description="Most recently updated records."
          className="xl:col-span-2"
        >
          {recent.length === 0 ? (
            <p className="text-sm text-slate-500">No incidents recorded yet.</p>
          ) : (
            <IncidentTable rows={recent} />
          )}
        </Panel>

        <Panel title="Platform availability" description="Express health and overview soft-fail flags.">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="ops-label">API</dt>
              <dd className="font-medium">{data?.health?.api ?? '—'}</dd>
            </div>
            <div>
              <dt className="ops-label">Readiness</dt>
              <dd className="font-medium">{data?.health?.readiness ?? '—'}</dd>
            </div>
            <div>
              <dt className="ops-label">Database</dt>
              <dd className="font-medium">{data?.health?.database ?? '—'}</dd>
            </div>
            <div>
              <dt className="ops-label">Live telemetry required</dt>
              <dd className="font-medium">{String(data?.liveTelemetryRequired ?? false)}</dd>
            </div>
          </dl>
        </Panel>

        <Panel title="Services burning error budget" description="Requires SLO evaluation payloads — none invented here.">
          <p className="text-sm text-slate-500">
            Open{' '}
            <Link className="text-teal-800 underline" to="/slo">
              SLO & Error Budget
            </Link>{' '}
            to evaluate burn rates from telemetry observations. Overview does not fabricate burn status.
          </p>
        </Panel>
      </div>
    </div>
  );
}

/**
 * @param {{ rows: Array<object> }} props
 */
function IncidentTable({ rows }) {
  return (
    <div className="overflow-x-auto">
      <table className="ops-table">
        <thead>
          <tr>
            <th>Incident</th>
            <th>Severity</th>
            <th>Status</th>
            <th>Service</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                <Link className="font-medium text-teal-800 hover:underline" to={`/incidents/${row.id}`}>
                  {row.summary || row.id}
                </Link>
              </td>
              <td>
                <SeverityBadge severity={row.severity} />
              </td>
              <td>
                <StatusBadge status={row.status} />
              </td>
              <td className="font-mono text-xs">{row.serviceId}</td>
              <td className="whitespace-nowrap text-xs text-slate-500">
                {formatTimestamp(row.updatedAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
