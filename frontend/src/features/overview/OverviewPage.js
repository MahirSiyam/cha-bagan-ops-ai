import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Radio,
  Server,
  Siren,
  UserRound,
} from 'lucide-react';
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
  const { token, operator, email } = useOperator();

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

  const pollQuery = useQuery({
    queryKey: ['telemetry-poll-status', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.pollStatus(token),
    refetchInterval: 10_000,
    retry: 0,
  });

  const alertsQuery = useQuery({
    queryKey: ['v1', 'alerts', 'firing', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.listSloAlerts(token, { status: 'FIRING' }),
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

  const poll = pollQuery.data;
  const displayName = operator?.displayName ?? email?.split('@')[0] ?? 'Operator';

  return (
    <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_19rem] xl:gap-5">
      <div className="min-w-0">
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

        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <MetricTile
            label="Active incidents"
            value={active.length}
            tone={active.length ? 'warn' : 'ok'}
            icon={<Siren className="h-5 w-5" />}
            chipClassName="bg-amber-50 text-amber-700"
          />
          <MetricTile
            label="Pending approvals"
            value={pendingApproval.length}
            tone={pendingApproval.length ? 'warn' : 'default'}
            icon={<CheckCircle2 className="h-5 w-5" />}
            chipClassName="bg-sky-50 text-sky-700"
          />
          <MetricTile
            label="Services catalogued"
            value={(data?.services ?? []).length}
            hint="From directory API"
            icon={<Server className="h-5 w-5" />}
            chipClassName="bg-orange-50 text-orange-700"
          />
          <MetricTile
            label="Platform readiness"
            value={data?.health?.readiness ?? '—'}
            tone={platformTone}
            hint={data?.health?.database === 'up' ? 'API readable' : 'History remains readable'}
            icon={<Activity className="h-5 w-5" />}
            chipClassName="bg-[#c6f13a]/35 text-ops-ink"
          />
        </div>

        <LiveMonitoringPanel />

        <div className="grid gap-4 lg:grid-cols-2">
          <Panel
            title="Active incidents"
            description="Bounded polling every 15s while this view is open."
            actions={
              <Link className="text-xs font-bold text-ops-ink hover:underline" to="/incidents">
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
            className="lg:col-span-2"
          >
            {recent.length === 0 ? (
              <p className="text-sm text-slate-500">No incidents recorded yet.</p>
            ) : (
              <IncidentTable rows={recent} />
            )}
          </Panel>

          <Panel title="Platform availability" description="Express health and overview soft-fail flags.">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div className="rounded-2xl bg-slate-50 px-3 py-2">
                <dt className="ops-label">API</dt>
                <dd className="mt-1 font-semibold">{data?.health?.api ?? '—'}</dd>
              </div>
              <div className="rounded-2xl bg-slate-50 px-3 py-2">
                <dt className="ops-label">Readiness</dt>
                <dd className="mt-1 font-semibold">{data?.health?.readiness ?? '—'}</dd>
              </div>
              <div className="rounded-2xl bg-slate-50 px-3 py-2">
                <dt className="ops-label">Database</dt>
                <dd className="mt-1 font-semibold">{data?.health?.database ?? '—'}</dd>
              </div>
              <div className="rounded-2xl bg-slate-50 px-3 py-2">
                <dt className="ops-label">Live telemetry required</dt>
                <dd className="mt-1 font-semibold">{String(data?.liveTelemetryRequired ?? false)}</dd>
              </div>
            </dl>
          </Panel>

          <Panel
            title="Services burning error budget"
            description="FIRING alerts from GET /api/v1/alerts — none invented here."
            actions={
              <Link className="text-xs font-bold text-ops-ink hover:underline" to="/slo">
                SLO page
              </Link>
            }
          >
            {alertsQuery.isLoading ? (
              <p className="text-sm text-slate-500">Loading alerts…</p>
            ) : alertsQuery.isError ? (
              <p className="text-sm text-amber-800">{alertsQuery.error.message}</p>
            ) : (alertsQuery.data?.items ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">
                No FIRING SLO alerts. Evaluate burn rates on the SLO page to persist alerts.
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {(alertsQuery.data?.items ?? []).slice(0, 8).map((alert) => (
                  <li
                    key={alert.id}
                    className="flex items-start justify-between gap-3 rounded-2xl bg-amber-50 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ops-ink">
                        {alert.serviceId ?? alert.merchantId ?? 'SLO alert'}
                      </p>
                      <p className="truncate text-xs text-slate-600">
                        {alert.tier != null ? `Tier ${alert.tier}` : alert.kind ?? 'burn'}
                        {alert.message ? ` · ${alert.message}` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">
                      {alert.status ?? 'FIRING'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      {/* Right rail — Overview only */}
      <aside className="mt-6 space-y-4 xl:mt-0">
        <Panel>
          <div className="flex items-center gap-3">
            <div className="flex h-14 w-14 items-center justify-center rounded-3xl bg-ops-sidebar text-lg font-extrabold text-[#c6f13a]">
              {(displayName || 'O').slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="truncate text-base font-bold text-ops-ink">{displayName}</p>
              <p className="truncate text-xs text-slate-500">{operator?.role ?? 'Operator'}</p>
            </div>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-2xl bg-slate-50 px-3 py-2">
              <dt className="text-slate-500">Email</dt>
              <dd className="mt-0.5 truncate font-semibold text-ops-ink">{email ?? '—'}</dd>
            </div>
            <div className="rounded-2xl bg-slate-50 px-3 py-2">
              <dt className="text-slate-500">Role</dt>
              <dd className="mt-0.5 font-semibold text-ops-ink">{operator?.role ?? '—'}</dd>
            </div>
          </dl>
        </Panel>

        <Panel title="Poll worker" description="Live detection cycle">
          {pollQuery.isLoading ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : pollQuery.isError ? (
            <p className="text-sm text-amber-800">Poll status unavailable</p>
          ) : (
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between rounded-2xl bg-slate-50 px-3 py-2">
                <span className="inline-flex items-center gap-2 text-slate-600">
                  <Radio className="h-4 w-4" /> Status
                </span>
                <span className="font-bold text-ops-ink">
                  {poll?.worker?.running ? 'Running' : 'Stopped'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-2xl bg-slate-50 px-3 py-2">
                <span className="inline-flex items-center gap-2 text-slate-600">
                  <Clock3 className="h-4 w-4" /> Interval
                </span>
                <span className="font-semibold tabular-nums">
                  {poll?.worker?.intervalMs != null
                    ? `${Math.round(poll.worker.intervalMs / 1000)}s`
                    : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-2xl bg-slate-50 px-3 py-2">
                <span className="inline-flex items-center gap-2 text-slate-600">
                  <AlertTriangle className="h-4 w-4" /> This run
                </span>
                <span className="font-bold tabular-nums text-ops-ink">
                  {poll?.activeIncidents?.length ?? 0}
                </span>
              </div>
              {(poll?.sources ?? []).map((src) => (
                <div
                  key={src.source}
                  className="flex items-center justify-between rounded-2xl bg-slate-50 px-3 py-2"
                >
                  <span className="text-slate-600">{src.source}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                      src.status === 'UP'
                        ? 'bg-[#c6f13a]/40 text-ops-ink'
                        : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {src.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Quick links">
          <div className="flex flex-col gap-2">
            <Link className="ops-btn-primary justify-between" to="/incidents">
              Incidents <Siren className="h-4 w-4" />
            </Link>
            <Link className="ops-btn-dark justify-between" to="/telemetry-health">
              Telemetry Health <Radio className="h-4 w-4" />
            </Link>
            <Link className="ops-btn justify-between" to="/slo">
              SLO & Error Budget <Activity className="h-4 w-4" />
            </Link>
            <Link className="ops-btn justify-between" to="/settings">
              Settings <UserRound className="h-4 w-4" />
            </Link>
          </div>
        </Panel>
      </aside>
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
                <Link
                  className="font-semibold text-ops-ink underline decoration-[#c6f13a]/60 underline-offset-2 hover:decoration-[#c6f13a]"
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
