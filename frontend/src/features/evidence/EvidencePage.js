import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';
import { formatTimestamp } from '../../lib/status.js';
import { EvidenceCorrelationPanel } from './EvidenceCorrelationPanel.js';

/** Match ops.evidence_kind enum from the API / DB. */
const KINDS = [
  { id: '', label: 'All' },
  { id: 'METRIC', label: 'Metric' },
  { id: 'LOG', label: 'Log' },
  { id: 'TRACE', label: 'Trace' },
  { id: 'REQUEST', label: 'Request' },
  { id: 'CONFIG_REVISION', label: 'Config revision' },
  { id: 'AUDIT', label: 'Audit' },
  { id: 'DEPLOYMENT', label: 'Deployment' },
  { id: 'CONTROLLER', label: 'Controller' },
  { id: 'HEALTH', label: 'Health' },
];

/**
 * Human-readable line from API evidence payload (never invents counts).
 * @param {any} row
 */
function evidenceSummary(row) {
  const payload = row?.payload && typeof row.payload === 'object' ? row.payload : {};
  if (typeof payload.summary === 'string' && payload.summary.trim()) return payload.summary;

  switch (row.kind) {
    case 'METRIC': {
      const n = Array.isArray(payload.samples) ? payload.samples.length : 0;
      const name = payload.metricName ?? payload.name ?? 'metrics';
      return `${name} · ${n} sample${n === 1 ? '' : 's'} · source ${row.source ?? '—'}`;
    }
    case 'LOG': {
      const n = Array.isArray(payload.entries) ? payload.entries.length : 0;
      return `${n} log entr${n === 1 ? 'y' : 'ies'} · source ${row.source ?? '—'}`;
    }
    case 'TRACE': {
      const n = Array.isArray(payload.spans) ? payload.spans.length : 0;
      const tid = payload.traceId ?? row.traceId ?? '—';
      return `${n} span${n === 1 ? '' : 's'} · trace ${tid}`;
    }
    case 'REQUEST': {
      const count = payload.observationCount ?? payload.observationsStored;
      const digest = payload.fixtureDigest
        ? String(payload.fixtureDigest).slice(0, 12)
        : null;
      const parts = [
        count != null ? `${count} observation(s) stored` : null,
        payload.fixtureVersion ? `fixture v${payload.fixtureVersion}` : null,
        digest ? `digest ${digest}…` : null,
        row.source ? `source ${row.source}` : null,
      ].filter(Boolean);
      return parts.join(' · ') || 'Request / fixture evidence';
    }
    default:
      break;
  }

  if (payload.message) return String(payload.message);
  try {
    return JSON.stringify(payload).slice(0, 160);
  } catch {
    return '—';
  }
}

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

  const incidentIdFromQuery = searchParams.get('incidentId') ?? '';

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
        includeObservations: true,
      }),
  });

  const evidenceRows = evidenceQuery.data?.evidence ?? [];
  const observations = evidenceQuery.data?.observations ?? [];
  const run = evidenceQuery.data?.run ?? null;

  const runLabel = useMemo(() => {
    if (!run) return null;
    return [
      run.scenarioCode ? `Scenario ${run.scenarioCode}` : null,
      run.status ? `status ${run.status}` : null,
      run.source ? `source ${run.source}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
  }, [run]);

  return (
    <div>
      <PageHeader
        title="Evidence Explorer"
        description="Run-scoped evidence from telemetry APIs, plus R9 incident correlation (queries, graph, gaps)."
      />

      {incidentIdFromQuery ? (
        <div className="mb-4">
          <EvidenceCorrelationPanel token={token} incidentId={incidentIdFromQuery} />
        </div>
      ) : null}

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
        {submittedRunId && runLabel ? (
          <p className="mt-2 text-xs text-slate-500">
            Run {submittedRunId.slice(0, 8)}… · {runLabel}
          </p>
        ) : null}
      </Panel>

      {!submittedRunId ? (
        <StatePanel variant="empty" message="Enter a run ID to retrieve evidence." />
      ) : evidenceQuery.isLoading ? (
        <StatePanel variant="loading" />
      ) : evidenceQuery.isError ? (
        <StatePanel variant="error" message={evidenceQuery.error.message} />
      ) : (
        <div className="space-y-4">
          <Panel
            title="Evidence records"
            description={`${evidenceRows.length} row(s) from ops.evidence_records`}
          >
            {evidenceRows.length === 0 ? (
              <StatePanel
                variant="empty"
                message="No evidence rows for this query. Fixture replay stores REQUEST evidence; METRIC/LOG/TRACE appear only when adapters return samples."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Kind</th>
                      <th>Service</th>
                      <th>Source</th>
                      <th>Summary</th>
                      <th>Observed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evidenceRows.map((row) => (
                      <tr key={row.id}>
                        <td className="text-xs font-medium">{row.kind ?? '—'}</td>
                        <td className="font-mono text-xs">{row.serviceId ?? '—'}</td>
                        <td className="font-mono text-[11px] text-slate-500">{row.source ?? '—'}</td>
                        <td className="max-w-lg text-sm">{evidenceSummary(row)}</td>
                        <td className="whitespace-nowrap text-xs text-slate-500">
                          {formatTimestamp(row.observedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Observations"
            description={`${observations.length} row(s) from ops.telemetry_observations for this run`}
          >
            {observations.length === 0 ? (
              <StatePanel variant="empty" message="No observations for this run / filter." />
            ) : (
              <div className="overflow-x-auto">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Key</th>
                      <th>Service</th>
                      <th>Route</th>
                      <th>Outcome</th>
                      <th>Status</th>
                      <th>Latency</th>
                      <th>Observed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {observations.map((o) => (
                      <tr key={o.id ?? o.observationKey}>
                        <td className="font-mono text-[11px]">{o.observationKey ?? '—'}</td>
                        <td className="font-mono text-xs">{o.serviceId ?? '—'}</td>
                        <td className="text-xs">{o.route ?? '—'}</td>
                        <td className="text-xs font-medium">{o.outcome ?? '—'}</td>
                        <td className="tabular-nums text-xs">{o.statusCode ?? '—'}</td>
                        <td className="tabular-nums text-xs">
                          {o.latencyMs != null ? `${o.latencyMs} ms` : '—'}
                        </td>
                        <td className="whitespace-nowrap text-xs text-slate-500">
                          {formatTimestamp(o.observedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
