import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useIncidents, useIncidentHistory } from '../../hooks/useIncidents.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';
import { formatTimestamp } from '../../lib/status.js';

export function AuditPage() {
  return (
    <RequireAuth>
      <AuditBody />
    </RequireAuth>
  );
}

function AuditBody() {
  const { token } = useOperator();
  const incidentsQuery = useIncidents({});
  const [incidentId, setIncidentId] = useState('');
  const history = useIncidentHistory(incidentId || undefined);

  const auditQuery = useQuery({
    queryKey: ['incident-audit', incidentId, token],
    enabled: Boolean(token) && Boolean(incidentId),
    queryFn: () => opsApi.incidentAudit(token, incidentId),
  });

  const events = auditQuery.data?.auditEvents ?? history.data?.auditEvents ?? [];
  const executions = history.data?.executions ?? [];
  const verifications = history.data?.verifications ?? [];
  const refused = executions.filter((e) => e.status === 'REFUSED');

  return (
    <div>
      <PageHeader
        title="Audit History"
        description="Machine and human decisions, state transitions, approvals, refused actions, executions, and verifications."
      />

      <Panel className="mb-4" title="Select incident">
        <select
          className="ops-input"
          value={incidentId}
          onChange={(e) => setIncidentId(e.target.value)}
        >
          <option value="">Choose…</option>
          {(incidentsQuery.data?.incidents ?? []).map((inc) => (
            <option key={inc.id} value={inc.id}>
              {(inc.summary || inc.id).slice(0, 80)}
            </option>
          ))}
        </select>
      </Panel>

      {!incidentId ? (
        <StatePanel variant="empty" message="Select an incident to load audit history." />
      ) : auditQuery.isLoading || history.isLoading ? (
        <StatePanel variant="loading" />
      ) : auditQuery.isError && history.isError ? (
        <StatePanel variant="error" message={auditQuery.error.message} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {auditQuery.isError ? (
            <div className="xl:col-span-2">
              <StatePanel
                variant="degraded"
                message={`Audit stream unavailable: ${auditQuery.error.message}. Showing history fallback if present.`}
              />
            </div>
          ) : null}
          {history.isError ? (
            <div className="xl:col-span-2">
              <StatePanel
                variant="degraded"
                message={`Incident history unavailable: ${history.error.message}.`}
              />
            </div>
          ) : null}
          <Panel title="Decision & transition timeline">
            {events.length === 0 ? (
              <p className="text-sm text-slate-500">No audit events.</p>
            ) : (
              <ol className="max-h-[32rem] space-y-3 overflow-y-auto">
                {[...events]
                  .sort((a, b) => String(a.occurredAt).localeCompare(String(b.occurredAt)))
                  .map((ev) => (
                    <li key={String(ev.id)} className="rounded border border-slate-100 p-3 text-sm">
                      <p className="font-medium">{ev.eventType}</p>
                      <p className="text-xs text-slate-500">
                        {formatTimestamp(ev.occurredAt)} · {ev.actorLabel} · {ev.entityType}/
                        {ev.entityId}
                      </p>
                      <p className="mt-1 text-slate-700">{ev.note}</p>
                    </li>
                  ))}
              </ol>
            )}
          </Panel>

          <div className="space-y-4">
            <Panel title="Executions & refused actions">
              {executions.length === 0 ? (
                <p className="text-sm text-slate-500">No executions.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {executions.map((ex) => (
                    <li key={ex.id} className="rounded border border-slate-100 px-3 py-2">
                      <span className="font-medium">{ex.status}</span>
                      <span className="ml-2 font-mono text-[11px] text-slate-500">{ex.id}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs text-slate-500">Refused: {refused.length}</p>
            </Panel>

            <Panel title="Verification records">
              {verifications.length === 0 ? (
                <p className="text-sm text-slate-500">No verifications.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {verifications.map((v) => (
                    <li key={v.id} className="rounded border border-slate-100 px-3 py-2">
                      <p className="font-medium">{v.result}</p>
                      <p className="text-xs text-slate-500">{formatTimestamp(v.verifiedAt)}</p>
                      <p className="text-slate-700">{v.reason}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
