import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { SeverityBadge, StatusBadge } from '../../components/ui/Badge.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useIncidentHistory, useIncidentMutations } from '../../hooks/useIncidents.js';
import { useOperator } from '../../hooks/useOperator.js';
import { formatTimestamp } from '../../lib/status.js';
import { opsApi } from '../../services/ops-api.js';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { EvidenceCorrelationPanel } from '../evidence/EvidenceCorrelationPanel.js';

export function IncidentDetailPage() {
  return (
    <RequireAuth>
      <IncidentDetailBody />
    </RequireAuth>
  );
}

function IncidentDetailBody() {
  const { incidentId } = useParams();
  const { can } = useOperator();
  const historyQuery = useIncidentHistory(incidentId);
  const mutations = useIncidentMutations(incidentId);
  const { token } = useOperator();
  const qc = useQueryClient();

  const [reviewNote, setReviewNote] = useState('');
  const [closeForm, setCloseForm] = useState({
    verificationId: '',
    rationale: '',
    budgetConsumedFailures: '0',
    budgetBasis: 'MEASURED',
  });
  const [approveForm, setApproveForm] = useState({
    actionId: '',
    expectedDigest: '',
    rationale: '',
  });
  const [executeForm, setExecuteForm] = useState({
    actionId: '',
    expectedDigest: '',
    idempotencyKey: '',
  });
  const [busyKey, setBusyKey] = useState(/** @type {string|null} */ (null));
  const [actionError, setActionError] = useState(/** @type {string|null} */ (null));

  const approveMutation = useMutation({
    mutationFn: (body) => opsApi.approve(token, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['incident-history', incidentId] }),
  });
  const rejectMutation = useMutation({
    mutationFn: (body) => opsApi.reject(token, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['incident-history', incidentId] }),
  });
  const executeMutation = useMutation({
    mutationFn: (body) => opsApi.execute(token, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['incident-history', incidentId] }),
  });
  const safetyMutation = useMutation({
    mutationFn: (body) => opsApi.evaluateSafety(token, body),
  });

  if (historyQuery.isLoading) return <StatePanel variant="loading" />;
  if (historyQuery.isError) {
    return <StatePanel variant="error" message={historyQuery.error.message} />;
  }

  const {
    incident,
    attributions = [],
    plans = [],
    executions = [],
    verifications = [],
    closures = [],
    auditEvents = [],
  } = historyQuery.data ?? {};

  if (!incident) {
    return <StatePanel variant="empty" title="Incident not found" />;
  }

  const latestAttribution =
    attributions.find((a) => a.status === 'PROPOSED') ??
    attributions[attributions.length - 1] ??
    null;
  const latestVerification = [...verifications].sort((a, b) =>
    String(b.verifiedAt).localeCompare(String(a.verifiedAt)),
  )[0];

  /**
   * @param {string} key
   * @param {() => Promise<unknown>} fn
   */
  async function runAction(key, fn) {
    if (busyKey) return;
    setBusyKey(key);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div>
      <PageHeader
        title={incident.summary || incident.id}
        description={`Service ${incident.serviceId} · fingerprint ${incident.fingerprint}`}
        actions={
          <Link className="ops-btn" to="/incidents">
            Back to list
          </Link>
        }
      />

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityBadge severity={incident.severity} />
          <StatusBadge status={incident.status} />
        </div>
        <div className="flex min-w-0 flex-col gap-0.5 text-xs text-slate-500 sm:flex-row sm:gap-3">
          <span className="truncate">Decision: {incident.decisionStatus}</span>
          <span className="truncate">Entered {formatTimestamp(incident.statusEnteredAt)}</span>
        </div>
      </div>

      {actionError ? (
        <div className="mb-4">
          <StatePanel variant="error" message={actionError} />
        </div>
      ) : null}

      <div className="mb-4">
        <EvidenceCorrelationPanel token={token} incidentId={incident.id} />
      </div>

      <div className="mb-4 grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
        <button
          type="button"
          className="ops-btn w-full sm:w-auto"
          disabled={Boolean(busyKey)}
          onClick={() => runAction('investigate', () => mutations.investigate.mutateAsync({}))}
        >
          {busyKey === 'investigate' ? 'Investigating…' : 'Run investigation'}
        </button>
        <button
          type="button"
          className="ops-btn w-full sm:w-auto"
          disabled={Boolean(busyKey)}
          onClick={() => runAction('blast', () => mutations.blastRadius.mutateAsync({}))}
        >
          Assess blast radius
        </button>
        <button
          type="button"
          className="ops-btn w-full sm:w-auto"
          disabled={Boolean(busyKey)}
          onClick={() => runAction('severity', () => mutations.severity.mutateAsync({}))}
        >
          Determine severity
        </button>
        <button
          type="button"
          className="ops-btn w-full sm:w-auto"
          disabled={Boolean(busyKey)}
          onClick={() =>
            runAction('propose', () => mutations.propose.mutateAsync({ useLlm: false }))
          }
        >
          Propose remediation
        </button>
        <button
          type="button"
          className="ops-btn w-full sm:w-auto"
          disabled={Boolean(busyKey)}
          onClick={() => runAction('verify', () => mutations.verify.mutateAsync({}))}
        >
          Verify recovery
        </button>
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <Panel title="Lifecycle timeline" description="Audit state transitions and decisions">
          {auditEvents.length === 0 ? (
            <p className="text-sm text-slate-500">No audit events yet.</p>
          ) : (
            <ol className="space-y-3">
              {[...auditEvents]
                .sort((a, b) => String(a.occurredAt).localeCompare(String(b.occurredAt)))
                .map((ev) => (
                  <li key={String(ev.id)} className="border-l-2 border-slate-200 pl-3">
                    <p className="text-sm font-medium text-slate-900">{ev.eventType}</p>
                    <p className="text-xs text-slate-500">
                      {formatTimestamp(ev.occurredAt)} · {ev.actorLabel}
                    </p>
                    <p className="mt-1 text-sm text-slate-700">{ev.note}</p>
                  </li>
                ))}
            </ol>
          )}
        </Panel>

        <Panel title="Root cause attribution">
          {!latestAttribution ? (
            <p className="text-sm text-slate-500">No attribution recorded.</p>
          ) : (
            <div className="space-y-2 text-sm">
              <p>
                <span className="ops-label">Status</span>{' '}
                <span className="font-medium">{latestAttribution.status}</span>
              </p>
              <p>
                <span className="ops-label">Cause</span>{' '}
                {latestAttribution.causeType} @ {latestAttribution.causalServiceId ?? '—'}
              </p>
              <p className="text-slate-700">
                {latestAttribution.explanation ?? latestAttribution.rationale ?? '—'}
              </p>
              {latestAttribution.ruledOut ? (
                <pre className="overflow-x-auto rounded bg-slate-50 p-2 text-xs">
                  {JSON.stringify(latestAttribution.ruledOut, null, 2)}
                </pre>
              ) : null}
              {latestAttribution.missingEvidence ? (
                <pre className="overflow-x-auto rounded bg-amber-50 p-2 text-xs">
                  {JSON.stringify(latestAttribution.missingEvidence, null, 2)}
                </pre>
              ) : null}

              {latestAttribution.status === 'PROPOSED' ? (
                <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                  <textarea
                    className="ops-input"
                    rows={2}
                    placeholder="Review note"
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="ops-btn-primary"
                      disabled={!can('REVIEW_ATTRIBUTION') || Boolean(busyKey)}
                      onClick={() =>
                        runAction('confirm', () =>
                          mutations.reviewAttribution.mutateAsync({
                            attributionId: latestAttribution.id,
                            decision: 'CONFIRMED',
                            reviewNote,
                          }),
                        )
                      }
                    >
                      Confirm attribution
                    </button>
                    <button
                      type="button"
                      className="ops-btn-danger"
                      disabled={!can('REVIEW_ATTRIBUTION') || Boolean(busyKey)}
                      onClick={() =>
                        runAction('decline', () =>
                          mutations.reviewAttribution.mutateAsync({
                            attributionId: latestAttribution.id,
                            decision: 'DECLINED',
                            reviewNote,
                          }),
                        )
                      }
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </Panel>

        <Panel title="Blast radius & severity">
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="ops-label">Severity reason</dt>
              <dd>{incident.severityReason ?? '—'}</dd>
            </div>
            <div>
              <dt className="ops-label">Category</dt>
              <dd>{incident.category ?? '—'}</dd>
            </div>
            <div>
              <dt className="ops-label">Recurrence of</dt>
              <dd className="font-mono text-xs">{incident.recurrenceOf ?? '—'}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-slate-500">
            Detailed blast-radius assessments are returned by the assess endpoint and stored
            server-side; use “Assess blast radius” above.
          </p>
        </Panel>

        <Panel title="Remediation plans">
          {plans.length === 0 ? (
            <p className="text-sm text-slate-500">No plans yet.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {plans.map((plan) => (
                <li key={plan.id} className="rounded border border-slate-100 p-3">
                  <p className="font-medium">
                    v{plan.version} · {plan.status}
                  </p>
                  <p className="text-slate-600">{plan.summary}</p>
                  <p className="mt-1 font-mono text-[11px] text-slate-400">{plan.id}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Human approval / reject" description="Server enforces APPROVE_PLAN.">
          <div className="grid gap-2">
            <input
              className="ops-input"
              placeholder="Action ID"
              value={approveForm.actionId}
              onChange={(e) => setApproveForm((f) => ({ ...f, actionId: e.target.value }))}
            />
            <input
              className="ops-input"
              placeholder="Expected action digest"
              value={approveForm.expectedDigest}
              onChange={(e) =>
                setApproveForm((f) => ({ ...f, expectedDigest: e.target.value }))
              }
            />
            <textarea
              className="ops-input"
              rows={2}
              placeholder="Rationale"
              value={approveForm.rationale}
              onChange={(e) => setApproveForm((f) => ({ ...f, rationale: e.target.value }))}
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="ops-btn-primary"
                disabled={!can('APPROVE_PLAN') || Boolean(busyKey)}
                onClick={() =>
                  runAction('approve', () => approveMutation.mutateAsync(approveForm))
                }
              >
                Approve
              </button>
              <button
                type="button"
                className="ops-btn-danger"
                disabled={!can('APPROVE_PLAN') || Boolean(busyKey)}
                onClick={() =>
                  runAction('reject', () =>
                    rejectMutation.mutateAsync({
                      actionId: approveForm.actionId,
                      rationale: approveForm.rationale,
                    }),
                  )
                }
              >
                Reject
              </button>
              <button
                type="button"
                className="ops-btn"
                disabled={Boolean(busyKey) || !approveForm.actionId}
                onClick={() =>
                  runAction('safety', () =>
                    safetyMutation.mutateAsync({
                      actionId: approveForm.actionId,
                      operatorAuthorized: true,
                    }),
                  )
                }
              >
                Evaluate safety
              </button>
            </div>
            {safetyMutation.data ? (
              <pre className="overflow-x-auto rounded bg-slate-50 p-2 text-xs">
                {JSON.stringify(safetyMutation.data, null, 2)}
              </pre>
            ) : null}
          </div>
        </Panel>

        <Panel title="Execute remediation" description="Idempotent; never auto-resolves.">
          <div className="grid gap-2">
            <input
              className="ops-input"
              placeholder="Action ID"
              value={executeForm.actionId}
              onChange={(e) => setExecuteForm((f) => ({ ...f, actionId: e.target.value }))}
            />
            <input
              className="ops-input"
              placeholder="Expected digest"
              value={executeForm.expectedDigest}
              onChange={(e) =>
                setExecuteForm((f) => ({ ...f, expectedDigest: e.target.value }))
              }
            />
            <input
              className="ops-input"
              placeholder="Idempotency key"
              value={executeForm.idempotencyKey}
              onChange={(e) =>
                setExecuteForm((f) => ({ ...f, idempotencyKey: e.target.value }))
              }
            />
            <button
              type="button"
              className="ops-btn-primary"
              disabled={!can('EXECUTE_REMEDIATION') || Boolean(busyKey)}
              onClick={() =>
                runAction('execute', () =>
                  executeMutation.mutateAsync({
                    incidentId,
                    ...executeForm,
                  }),
                )
              }
            >
              {busyKey === 'execute' ? 'Executing…' : 'Execute'}
            </button>
          </div>
          {executions.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Action</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {executions.map((ex) => (
                    <tr key={ex.id}>
                      <td>{ex.status}</td>
                      <td className="font-mono text-xs">{ex.actionId}</td>
                      <td className="text-xs">{formatTimestamp(ex.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Panel>

        <Panel title="Recovery verification & closure">
          {latestVerification ? (
            <div className="mb-3 space-y-1 text-sm">
              <p>
                Result: <strong>{latestVerification.result}</strong>
              </p>
              <p>Cause removed: {String(latestVerification.causeRemoved)}</p>
              <p>Symptom resolved: {String(latestVerification.symptomResolved)}</p>
              <p className="text-slate-600">{latestVerification.reason}</p>
            </div>
          ) : (
            <p className="mb-3 text-sm text-slate-500">No verification yet.</p>
          )}

          <div className="grid gap-2">
            <input
              className="ops-input"
              placeholder="Verification ID"
              value={closeForm.verificationId}
              onChange={(e) =>
                setCloseForm((f) => ({ ...f, verificationId: e.target.value }))
              }
            />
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
              placeholder="Budget consumed (failures)"
              value={closeForm.budgetConsumedFailures}
              onChange={(e) =>
                setCloseForm((f) => ({ ...f, budgetConsumedFailures: e.target.value }))
              }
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
              disabled={
                !can('CLOSE_INCIDENT') ||
                Boolean(busyKey) ||
                incident.status !== 'VERIFYING'
              }
              onClick={() =>
                runAction('close', () =>
                  mutations.close.mutateAsync({
                    verificationId: closeForm.verificationId || latestVerification?.id,
                    rationale: closeForm.rationale,
                    budgetConsumedFailures: Number(closeForm.budgetConsumedFailures),
                    budgetBasis: closeForm.budgetBasis,
                  }),
                )
              }
            >
              Close incident
            </button>
            <button
              type="button"
              className="ops-btn"
              disabled={!can('CLOSE_INCIDENT') || Boolean(busyKey) || incident.status !== 'RESOLVED'}
              onClick={() =>
                runAction('reopen', () =>
                  mutations.reopen.mutateAsync({
                    rationale: 'Recurrence observed — reopening for investigation',
                    createLinkedIncident: true,
                  }),
                )
              }
            >
              Reopen + link recurrence
            </button>
          </div>

          {closures.length > 0 ? (
            <div className="mt-3 text-xs text-slate-500">
              Closures preserved: {closures.length}
            </div>
          ) : null}
        </Panel>
      </div>
    </div>
  );
}
