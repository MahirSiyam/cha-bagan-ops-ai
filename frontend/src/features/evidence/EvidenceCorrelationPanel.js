import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { opsApi } from '../../services/ops-api.js';
import { formatTimestamp } from '../../lib/status.js';

/**
 * Normalize bundle field access (API may return camelCase from PG mapper).
 * @param {any} bundle
 */
function readCompleteness(bundle) {
  return bundle?.completeness ?? {};
}

/**
 * @param {any} bundle
 */
function readBudget(bundle) {
  const raw = bundle?.queryBudget ?? bundle?.query_budget ?? {};
  return {
    executed: raw.executed_queries ?? raw.executedQueries ?? 0,
    remaining: raw.remaining_queries ?? raw.remainingQueries ?? '—',
    exhausted: Boolean(raw.budget_exhausted ?? raw.budgetExhausted),
  };
}

/**
 * R9 investigation overview: completeness, graph, gaps, query inspector.
 * @param {{ token: string, incidentId: string }} props
 */
export function EvidenceCorrelationPanel({ token, incidentId }) {
  const qc = useQueryClient();

  const summaryQuery = useQuery({
    queryKey: ['incident-evidence', incidentId, token],
    enabled: Boolean(token) && Boolean(incidentId),
    queryFn: () => opsApi.getIncidentEvidenceSummary(token, incidentId),
    refetchOnWindowFocus: false,
  });

  const correlateMutation = useMutation({
    /**
     * @param {{ skipLiveQueries?: boolean, expandDependencies?: boolean } | void} vars
     */
    mutationFn: (vars) =>
      opsApi.correlateIncidentEvidence(token, incidentId, {
        expandDependencies: vars?.expandDependencies === true,
        // Default interactive path uses stored evidence so the panel does not hang on live backends.
        skipLiveQueries: vars?.skipLiveQueries !== false,
      }),
    onSuccess: (data) => {
      // Prefer mutation payload immediately; then refresh summary.
      qc.setQueryData(['incident-evidence', incidentId, token], {
        investigation: data.investigation,
        bundle: data.bundle,
        queries: data.queries ?? [],
        gaps: data.gaps ?? [],
        correlations: data.graph?.edges ?? [],
      });
      qc.invalidateQueries({ queryKey: ['incident-evidence', incidentId] });
    },
  });

  const summary = correlateMutation.data
    ? {
        investigation: correlateMutation.data.investigation,
        bundle: correlateMutation.data.bundle,
        queries: correlateMutation.data.queries ?? [],
        gaps: correlateMutation.data.gaps ?? [],
      }
    : summaryQuery.data;

  const bundle = summary?.bundle ?? null;
  const graph = bundle?.graph ?? { nodes: [], edges: [] };
  const queries = summary?.queries ?? [];
  const gaps = summary?.gaps ?? [];
  const completeness = readCompleteness(bundle);
  const budget = readBudget(bundle);
  const busy = correlateMutation.isPending;

  return (
    <div className="space-y-4">
      <Panel
        title="Evidence correlation (R9)"
        description="Query-driven evidence bundle from Express — metrics/logs/traces with provenance."
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="ops-btn-primary"
              disabled={busy}
              onClick={() => correlateMutation.mutate()}
            >
              {busy ? 'Correlating…' : 'Run evidence correlation'}
            </button>
            <button
              type="button"
              className="ops-btn"
              disabled={busy}
              onClick={() =>
                correlateMutation.mutate({
                  skipLiveQueries: false,
                  expandDependencies: false,
                })
              }
            >
              Include live queries
            </button>
          </div>
        }
      >
        {correlateMutation.isError ? (
          <StatePanel
            variant="error"
            message={
              correlateMutation.error instanceof Error
                ? correlateMutation.error.message
                : 'Correlation failed'
            }
          />
        ) : null}
        {busy ? (
          <StatePanel
            variant="loading"
            message="Running bounded telemetry queries and building the evidence bundle…"
          />
        ) : null}
        {!busy && summaryQuery.isLoading ? <StatePanel variant="loading" /> : null}
        {!busy && summaryQuery.isError ? (
          <StatePanel variant="error" message={summaryQuery.error.message} />
        ) : null}
        {!busy && !summaryQuery.isLoading && !bundle ? (
          <StatePanel
            variant="empty"
            message={
              summary?.investigation?.status === 'QUERYING'
                ? 'A previous correlation is still marked QUERYING (likely interrupted). Run evidence correlation again to finish a bundle from stored evidence.'
                : 'No investigation bundle yet. Run evidence correlation to query telemetry and build the graph.'
            }
          />
        ) : null}

        {bundle ? (
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <div>
              <p className="ops-label">Completeness</p>
              <p className="text-lg font-semibold">{bundle.status}</p>
              <p className="text-xs text-slate-500">
                Available:{' '}
                {(completeness.available_signals ?? completeness.availableSignals ?? []).join(
                  ', ',
                ) || '—'}
              </p>
            </div>
            <div>
              <p className="ops-label">Query budget</p>
              <p className="text-sm">
                {budget.executed} executed · {budget.remaining} remaining
              </p>
              <p className="text-xs text-slate-500">
                {budget.exhausted ? 'Budget exhausted' : 'Budget available'}
              </p>
            </div>
            <div>
              <p className="ops-label">Missing / blocking</p>
              <p className="text-sm">
                {(completeness.missing_signals ?? completeness.missingSignals ?? []).join(
                  ', ',
                ) || 'None recorded'}
              </p>
              <p className="text-xs text-slate-500">
                Blocking:{' '}
                {(completeness.blocking_gaps ?? completeness.blockingGaps ?? []).join(', ') ||
                  '—'}
              </p>
            </div>
          </div>
        ) : null}
      </Panel>

      {bundle ? (
        <>
          <Panel
            title="Evidence graph"
            description={`${(graph.nodes ?? []).length} nodes · ${(graph.edges ?? []).length} edges — verified vs candidate distinguished`}
          >
            <div className="overflow-x-auto">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>From</th>
                    <th>To</th>
                    <th>Method</th>
                    <th>Status</th>
                    <th>Causal?</th>
                  </tr>
                </thead>
                <tbody>
                  {(graph.edges ?? []).slice(0, 40).map((edge) => (
                    <tr key={edge.id ?? `${edge.sourceNodeId}-${edge.targetNodeId}-${edge.relationshipType}`}>
                      <td className="text-xs font-medium">{edge.relationshipType}</td>
                      <td className="font-mono text-[11px]">{edge.sourceNodeId}</td>
                      <td className="font-mono text-[11px]">{edge.targetNodeId}</td>
                      <td className="text-xs">{edge.correlationMethod}</td>
                      <td
                        className={
                          edge.validationStatus === 'VERIFIED'
                            ? 'text-xs text-emerald-700'
                            : edge.validationStatus === 'CANDIDATE'
                              ? 'text-xs text-amber-700'
                              : 'text-xs text-slate-500'
                        }
                      >
                        {edge.validationStatus}
                      </td>
                      <td className="text-xs">{edge.causalClaim ? 'yes' : 'no'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel
            title="Trace / span relationships"
            description="CLIENT/SERVER and missing spans from the graph"
          >
            <ul className="space-y-1 text-sm">
              {(graph.nodes ?? [])
                .filter((n) => n.type === 'TRACE' || n.type === 'SPAN' || n.type === 'EVIDENCE_GAP')
                .slice(0, 20)
                .map((n) => (
                  <li key={n.id} className="font-mono text-xs">
                    {n.type} · {n.id}
                    {n.attributes?.reason ? ` — ${n.attributes.reason}` : ''}
                  </li>
                ))}
              {(graph.nodes ?? []).filter((n) =>
                ['TRACE', 'SPAN', 'EVIDENCE_GAP'].includes(n.type),
              ).length === 0 ? (
                <li className="text-slate-500">No trace/span nodes in the latest graph.</li>
              ) : null}
            </ul>
          </Panel>

          <Panel
            title="Query inspector"
            description="Actual telemetry queries executed for this investigation"
          >
            {queries.length === 0 ? (
              <StatePanel variant="empty" message="No queries recorded." />
            ) : (
              <div className="overflow-x-auto">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Signal</th>
                      <th>Expression</th>
                      <th>Source</th>
                      <th>Results</th>
                      <th>Duration</th>
                      <th>Status</th>
                      <th>Link</th>
                    </tr>
                  </thead>
                  <tbody>
                    {queries.map((q) => (
                      <tr key={q.id}>
                        <td className="text-xs font-medium">{q.signalType}</td>
                        <td className="max-w-xs truncate font-mono text-[11px]">
                          {q.queryExpression}
                        </td>
                        <td className="text-xs">{q.dataSource}</td>
                        <td className="tabular-nums text-xs">{q.resultCount}</td>
                        <td className="tabular-nums text-xs">
                          {q.durationMs != null ? `${q.durationMs} ms` : '—'}
                        </td>
                        <td className="text-xs">{q.status}</td>
                        <td className="text-xs">
                          {q.uiLink ? (
                            <a
                              className="text-sky-700 underline"
                              href={q.uiLink}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open
                            </a>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Evidence gaps"
            description="Failed joins and missing evidence — not fabricated successes"
          >
            {gaps.length === 0 ? (
              <StatePanel variant="empty" message="No gaps recorded." />
            ) : (
              <div className="overflow-x-auto">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Impact</th>
                      <th>Reason</th>
                      <th>Review</th>
                      <th>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gaps.map((g) => (
                      <tr key={g.id}>
                        <td className="text-xs font-medium">{g.gapType}</td>
                        <td className="text-xs">{g.attributionImpact}</td>
                        <td className="max-w-md text-sm">{g.reason}</td>
                        <td className="text-xs">{g.reviewStatus}</td>
                        <td className="whitespace-nowrap text-xs text-slate-500">
                          {formatTimestamp(g.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      ) : null}
    </div>
  );
}
