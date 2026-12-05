import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { Badge } from '../../components/ui/Badge.js';
import { MetricTile } from '../../components/ui/MetricTile.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';
import { formatTimestamp } from '../../lib/status.js';

const STATUS_TONE = {
  SUCCEEDED: 'bg-[#c6f13a]/35 text-ops-ink',
  DEGRADED: 'bg-amber-50 text-amber-900',
  INSUFFICIENT_EVIDENCE: 'bg-slate-100 text-slate-700',
  FAILED: 'bg-red-50 text-red-800',
  RUNNING: 'bg-sky-50 text-sky-800',
  UP: 'bg-[#c6f13a]/35 text-ops-ink',
  DOWN: 'bg-red-50 text-red-800',
  UNKNOWN: 'bg-slate-100 text-slate-600',
};

/** @param {string} status */
function tone(status) {
  return STATUS_TONE[status] ?? 'bg-slate-100 text-slate-700 ring-slate-300';
}

/**
 * Relative time from the server-reported ISO timestamp. Display only.
 * @param {string|null|undefined} iso
 */
function ago(iso) {
  if (!iso) return '—';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (Number.isNaN(s)) return '—';
  if (s < 0) return `in ${Math.abs(s)}s`;
  if (s < 90) return `${s}s ago`;
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

/**
 * Live monitoring: everything shown is read from the backend's persisted poll state. When
 * the worker is off or a source is unreachable the panel says so — it never shows success
 * that did not happen.
 */
export function LiveMonitoringPanel() {
  const { token } = useOperator();
  const query = useQuery({
    queryKey: ['telemetry-poll-status', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.pollStatus(token),
    refetchInterval: 10_000,
    retry: 0,
  });

  return (
    <LiveMonitoringView
      isLoading={query.isLoading}
      error={query.isError ? query.error : null}
      data={query.data}
      onRetry={() => query.refetch()}
    />
  );
}

/**
 * Presentational view (kept pure so it can be rendered in tests without a query client).
 * @param {{ isLoading?: boolean, error?: Error|null, data?: any, onRetry?: () => void }} props
 */
export function LiveMonitoringView({ isLoading, error, data, onRetry }) {
  if (isLoading) {
    return <StatePanel variant="loading" title="Live monitoring" message="Reading poll worker status…" />;
  }
  if (error) {
    return (
      <StatePanel
        variant="error"
        title="Live monitoring status unavailable"
        message={error.message}
        action={
          <button type="button" className="ops-btn" onClick={onRetry}>
            Retry
          </button>
        }
      />
    );
  }
  if (!data) return null;

  const worker = data.worker;
  const stale =
    worker.running &&
    worker.lastPollAt &&
    Date.now() - Date.parse(worker.lastPollAt) > Math.max(worker.intervalMs * 6, 120_000);

  if (!worker.enabled) {
    return (
      <StatePanel
        variant="degraded"
        title="Autonomous detection is off"
        message="The telemetry poll worker is disabled (TELEMETRY_POLL_ENABLED=false). Incidents are only created from manually ingested telemetry."
      />
    );
  }

  const warnings = (data.services ?? []).flatMap((svc) =>
    (svc.warnings ?? [])
      .filter((w) => /^(INSUFFICIENT|LOKI_|TELEMETRY_GAP|OBSERVATIONS_SAMPLED|prometheus|loki)/.test(String(w)))
      .map((w) => ({ serviceId: svc.serviceId, text: String(w) })),
  );
  const insufficient = (data.services ?? []).filter((svc) => svc.detection?.outcome === 'INSUFFICIENT_EVIDENCE');
  const failures = (data.recentExecutions ?? []).filter((e) => e.status === 'FAILED' || e.status === 'DEGRADED');

  return (
    <div className="mb-6 space-y-4">
      {worker.mode !== 'live' ? (
        <StatePanel
          variant="degraded"
          title="Telemetry mode is not live"
          message={`TELEMETRY_MODE=${worker.mode}: poll cycles are recorded as skipped; nothing is collected from Prometheus or Loki.`}
        />
      ) : null}
      {!worker.running ? (
        <StatePanel
          variant="degraded"
          title="Poll worker not running in this API process"
          message="No cycles are executing here. Status below is the last persisted state."
        />
      ) : null}
      {stale ? (
        <StatePanel
          variant="degraded"
          title="Poll worker looks stalled"
          message={`Last completed cycle ${ago(worker.lastPollAt)} (interval ${Math.round(worker.intervalMs / 1000)}s).`}
        />
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Poll worker"
          value={worker.running ? 'Running' : 'Stopped'}
          tone={worker.running && !stale ? 'ok' : 'warn'}
          hint={`every ${Math.round(worker.intervalMs / 1000)}s, window ${Math.round(worker.queryWindowMs / 1000)}s`}
        />
        <MetricTile
          label="Last poll"
          value={ago(worker.lastPollAt)}
          hint={`Next: ${worker.nextPollAt ? ago(worker.nextPollAt) : '—'}`}
        />
        <MetricTile
          label="Last detection run"
          value={ago(worker.lastDetectionAt)}
          hint={worker.autoDetectionEnabled ? 'Auto-detection on' : 'Auto-detection OFF'}
          tone={worker.autoDetectionEnabled ? 'default' : 'warn'}
        />
        <MetricTile
          label="Active incidents (this run)"
          value={data.activeIncidents?.length ?? 0}
          tone={data.activeIncidents?.length ? 'warn' : 'ok'}
          hint={`${data.totals?.logEntries ?? 0} log lines / ${data.totals?.observationsStored ?? 0} stored (recent polls)`}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Telemetry sources" description="Prometheus (metrics / SLI) and Loki (logs / evidence).">
          <ul className="space-y-2 text-sm">
            {(data.sources ?? []).map((src) => (
              <li key={src.source} className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium text-slate-900">{src.source === 'PROMETHEUS' ? 'Prometheus' : 'Loki'}</p>
                  <p className="text-xs text-slate-500">
                    Last success {ago(src.lastSuccessAt)}
                    {src.latencyMs != null ? ` · ${src.latencyMs} ms` : ''}
                  </p>
                  {src.lastError ? (
                    <p className="mt-1 text-xs text-red-700">
                      {src.lastError} ({src.consecutiveFailures} consecutive failures)
                    </p>
                  ) : null}
                </div>
                <Badge className={tone(src.status)}>{src.status}</Badge>
              </li>
            ))}
          </ul>
          {failures.length > 0 ? (
            <p className="mt-3 text-xs text-amber-800">
              {failures.length} failed/degraded cycle(s) in recent history.
            </p>
          ) : null}
        </Panel>

        <Panel title="Active incidents from detection" description="Created by the poll worker or manual ingestion.">
          {(data.activeIncidents ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No active incidents for this run.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {data.activeIncidents.map((inc) => (
                <li key={inc.id} className="flex justify-between gap-3">
                  <Link
                    className="font-semibold text-ops-ink underline decoration-[#c6f13a]/60 underline-offset-2"
                    to={`/incidents/${inc.id}`}
                  >
                    {inc.summary || inc.id}
                  </Link>
                  <span className="text-xs text-slate-500">
                    {inc.serviceId} · {inc.status} · {formatTimestamp(inc.detectedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Latest poll per service" description="Counts and outcome come from the persisted poll execution.">
        {(data.services ?? []).length === 0 ? (
          <p className="text-sm text-slate-500">No poll cycle has completed yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Status</th>
                  <th>Series</th>
                  <th>Logs</th>
                  <th>Detection</th>
                  <th>Finished</th>
                </tr>
              </thead>
              <tbody>
                {data.services.map((svc) => (
                  <tr key={svc.serviceId}>
                    <td className="font-medium">{svc.serviceId}</td>
                    <td>
                      <Badge className={tone(svc.status)}>{svc.status}</Badge>
                    </td>
                    <td className="tabular-nums">{svc.metricSeries}</td>
                    <td className="tabular-nums">{svc.logEntries}</td>
                    <td className="text-xs">
                      {svc.detection?.incidentCreated
                        ? 'Incident created'
                        : svc.detection?.incidentId
                          ? 'Existing incident updated'
                          : svc.detection?.outcome === 'INSUFFICIENT_EVIDENCE'
                            ? `Insufficient evidence${svc.detection?.insufficient?.code ? ` (${svc.detection.insufficient.code})` : ''}`
                            : svc.detection?.notWorthyReason
                              ? `No incident (${svc.detection.notWorthyReason})`
                              : svc.detection?.outcome ?? '—'}
                    </td>
                    <td className="text-xs text-slate-500">{ago(svc.finishedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {insufficient.length > 0 || warnings.length > 0 ? (
        <Panel title="Evidence warnings" description="Missing or ambiguous telemetry is reported, never guessed.">
          <ul className="list-disc space-y-1 pl-5 text-xs text-amber-900">
            {insufficient.map((svc) => (
              <li key={`ins-${svc.serviceId}`}>
                {svc.serviceId}: insufficient evidence — {(svc.detection?.insufficient?.reasons ?? []).join('; ') || 'see poll execution'}
              </li>
            ))}
            {warnings.slice(0, 8).map((w, i) => (
              <li key={`w-${i}`}>
                {w.serviceId}: {w.text}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
