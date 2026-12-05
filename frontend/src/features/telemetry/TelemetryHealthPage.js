import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { MetricTile } from '../../components/ui/MetricTile.js';
import { Badge } from '../../components/ui/Badge.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';
import { formatTimestamp } from '../../lib/status.js';

const SOURCE_TONE = {
  HEALTHY: 'bg-[#c6f13a]/35 text-ops-ink',
  DEGRADED: 'bg-amber-50 text-amber-900 ring-amber-200',
  UNAVAILABLE: 'bg-red-50 text-red-800 ring-red-200',
  RECOVERING: 'bg-blue-50 text-blue-800 ring-blue-200',
};

const STATE_TONE = {
  NORMAL: 'ok',
  DEGRADED: 'warn',
  RECOVERING: 'warn',
};

export function TelemetryHealthPage() {
  return (
    <RequireAuth>
      <TelemetryHealthBody />
    </RequireAuth>
  );
}

function TelemetryHealthBody() {
  const { token } = useOperator();
  const healthQuery = useQuery({
    queryKey: ['telemetry-health', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.telemetryHealth(token),
    refetchInterval: 10_000,
    retry: 0,
  });
  const gapsQuery = useQuery({
    queryKey: ['telemetry-gaps', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.telemetryGaps(token),
    refetchInterval: 15_000,
    retry: 0,
  });
  const eventsQuery = useQuery({
    queryKey: ['telemetry-quality-events', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.telemetryQualityEvents(token, { limit: 40 }),
    refetchInterval: 15_000,
    retry: 0,
  });
  const runsQuery = useQuery({
    queryKey: ['telemetry-collection-runs', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.telemetryCollectionRuns(token),
    refetchInterval: 15_000,
    retry: 0,
  });

  if (healthQuery.isLoading) return <StatePanel variant="loading" />;
  if (healthQuery.isError) {
    return <StatePanel variant="error" message={healthQuery.error.message} />;
  }

  const data = healthQuery.data;
  const degraded = data?.platformState && data.platformState !== 'NORMAL';

  return (
    <div>
      <PageHeader
        title="Telemetry Health"
        description="OpenTelemetry Collector and Prometheus / Loki / Tempo freshness. Statuses are probed — never fabricated."
      />

      {degraded ? (
        <div className="mb-4">
          <StatePanel
            variant="degraded"
            title={`Collection mode: ${data.platformState}`}
            message={
              data.attributionAllowed
                ? (data.reasons ?? []).join(', ') || 'Telemetry quality is reduced.'
                : `Attribution/remediation gated. ${(data.reasons ?? []).join(', ')}`
            }
          />
        </div>
      ) : null}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Platform collection"
          value={data?.platformState ?? '—'}
          tone={STATE_TONE[data?.platformState] ?? 'default'}
          hint={data?.attributionAllowed ? 'Attribution allowed' : 'Attribution blocked'}
        />
        <MetricTile
          label="Collection lag"
          value={data?.lagMs == null ? '—' : `${Math.round(data.lagMs / 1000)}s`}
        />
        <MetricTile
          label="Captured"
          value={data?.capturedAt ? formatTimestamp(data.capturedAt) : '—'}
        />
        <MetricTile
          label="Quality events"
          value={eventsQuery.data?.events?.length ?? 0}
          tone={eventsQuery.data?.events?.length ? 'warn' : 'ok'}
        />
      </div>

      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Panel title="Telemetry sources" description="Collector availability alone does not imply backend health.">
          <ul className="space-y-2 text-sm">
            {(data?.sources ?? []).map((src) => (
              <li key={src.id} className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium text-slate-900">{src.kind}</p>
                  <p className="text-xs text-slate-500">
                    Last success {src.lastSuccessAt ? formatTimestamp(src.lastSuccessAt) : '—'}
                    {src.latencyMs != null ? ` · ${src.latencyMs} ms` : ''}
                    {src.lagMs != null ? ` · lag ${src.lagMs} ms` : ''}
                  </p>
                  {src.lastError ? (
                    <p className="mt-1 text-xs text-red-700">{src.lastError}</p>
                  ) : null}
                </div>
                <Badge className={SOURCE_TONE[src.status] ?? SOURCE_TONE.DEGRADED}>{src.status}</Badge>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Signal freshness" description="Last successful probe timestamps per backend.">
          <dl className="space-y-2 text-sm">
            {Object.entries(data?.freshness ?? {}).map(([key, value]) => (
              <div key={key} className="flex justify-between gap-3">
                <dt className="ops-label">{key}</dt>
                <dd>{value ? formatTimestamp(String(value)) : '—'}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>

      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <Panel title="Quality events" description="Broken traceparent, sampler suspicion, missing exemplars, gaps.">
          {eventsQuery.isLoading ? <StatePanel variant="loading" /> : null}
          {eventsQuery.isError ? (
            <StatePanel variant="error" message={eventsQuery.error.message} />
          ) : null}
          {!eventsQuery.isLoading && !eventsQuery.isError && (eventsQuery.data?.events ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No quality events recorded yet.</p>
          ) : null}
          {!eventsQuery.isLoading && !eventsQuery.isError && (eventsQuery.data?.events ?? []).length > 0 ? (
            <ul className="space-y-2 text-xs">
              {eventsQuery.data.events.map((ev) => (
                <li key={ev.id} className="rounded border border-slate-100 p-2">
                  <p className="font-medium text-slate-900">
                    {ev.code} · {ev.severity}
                  </p>
                  <p className="text-slate-600">{ev.message}</p>
                  <p className="mt-1 text-slate-400">
                    {formatTimestamp(ev.occurredAt)}
                    {ev.serviceId ? ` · ${ev.serviceId}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>

        <Panel title="Telemetry gaps" description="Permanently missing windows after outages / catch-up limits.">
          {gapsQuery.isLoading ? <StatePanel variant="loading" /> : null}
          {gapsQuery.isError ? (
            <StatePanel variant="error" message={gapsQuery.error.message} />
          ) : null}
          {!gapsQuery.isLoading && !gapsQuery.isError && (gapsQuery.data?.gaps ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No recorded gaps.</p>
          ) : null}
          {!gapsQuery.isLoading && !gapsQuery.isError && (gapsQuery.data?.gaps ?? []).length > 0 ? (
            <ul className="space-y-2 text-xs">
              {gapsQuery.data.gaps.map((gap) => (
                <li key={gap.id} className="rounded border border-amber-100 bg-amber-50/40 p-2">
                  <p className="font-medium">
                    {gap.source} · {gap.reason}
                  </p>
                  <p>
                    {formatTimestamp(gap.gapStart)} → {formatTimestamp(gap.gapEnd)}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>
      </div>

      <Panel title="Outage / recovery timeline" description="Persisted collection-run assessments.">
        {runsQuery.isLoading ? <StatePanel variant="loading" /> : null}
        {runsQuery.isError ? (
          <StatePanel variant="error" message={runsQuery.error.message} />
        ) : null}
        {!runsQuery.isLoading && !runsQuery.isError && (runsQuery.data?.collectionRuns ?? []).length === 0 ? (
          <p className="text-sm text-slate-500">No collection runs yet — open this page to probe.</p>
        ) : null}
        {!runsQuery.isLoading && !runsQuery.isError && (runsQuery.data?.collectionRuns ?? []).length > 0 ? (
          <div className="overflow-x-auto">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>State</th>
                  <th>Collector</th>
                  <th>Prom</th>
                  <th>Loki</th>
                  <th>Tempo</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {runsQuery.data.collectionRuns.slice(0, 20).map((run) => (
                  <tr key={run.id}>
                    <td className="text-xs">{formatTimestamp(run.startedAt)}</td>
                    <td>
                      <Badge className={SOURCE_TONE[run.platformState === 'NORMAL' ? 'HEALTHY' : 'DEGRADED']}>
                        {run.platformState}
                      </Badge>
                    </td>
                    <td className="text-xs">{run.collectorStatus}</td>
                    <td className="text-xs">{run.prometheusStatus}</td>
                    <td className="text-xs">{run.lokiStatus}</td>
                    <td className="text-xs">{run.tempoStatus}</td>
                    <td className="text-xs text-slate-500">{run.notes ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Panel>
    </div>
  );
}
