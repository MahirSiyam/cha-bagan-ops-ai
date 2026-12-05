import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { SeverityBadge, StatusBadge } from '../../components/ui/Badge.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useIncidents } from '../../hooks/useIncidents.js';
import { useOperator } from '../../hooks/useOperator.js';

export function ReviewPage() {
  return (
    <RequireAuth>
      <ReviewBody />
    </RequireAuth>
  );
}

function ReviewBody() {
  const { can } = useOperator();
  const query = useIncidents({ pollMs: 20_000 });
  const incidents = query.data?.incidents ?? [];

  const unattributed = incidents.filter(
    (i) => i.severity === 'UNATTRIBUTED' || i.status === 'NEEDS_REVIEW' || i.status === 'ATTRIBUTING',
  );
  const pendingApprovals = incidents.filter((i) => i.status === 'AWAITING_APPROVAL');
  const escalated = incidents.filter((i) => i.status === 'ESCALATED');

  return (
    <div>
      <PageHeader
        title="Human Review"
        description="Unattributed incidents, pending approvals, attribution correction, and escalations. Controls remain disabled without permission; server enforces."
      />

      <div className="mb-4 flex flex-wrap gap-2 text-xs">
        <span className="rounded bg-slate-100 px-2 py-1">
          REVIEW_ATTRIBUTION: {can('REVIEW_ATTRIBUTION') ? 'allowed' : 'disabled'}
        </span>
        <span className="rounded bg-slate-100 px-2 py-1">
          APPROVE_PLAN: {can('APPROVE_PLAN') ? 'allowed' : 'disabled'}
        </span>
        <span className="rounded bg-slate-100 px-2 py-1">
          CLOSE_INCIDENT: {can('CLOSE_INCIDENT') ? 'allowed' : 'disabled'}
        </span>
      </div>

      {query.isLoading ? <StatePanel variant="loading" /> : null}
      {query.isError ? <StatePanel variant="error" message={query.error.message} /> : null}

      {!query.isLoading && !query.isError ? (
        <div className="grid gap-4 xl:grid-cols-3">
          <ReviewList
            title="Unattributed / needs review"
            empty="No unattributed queues."
            rows={unattributed}
          />
          <ReviewList
            title="Pending approvals"
            empty="No pending approvals."
            rows={pendingApprovals}
          />
          <ReviewList title="Escalated" empty="No escalated incidents." rows={escalated} />
        </div>
      ) : null}

      <Panel className="mt-4" title="AI processing failures">
        <p className="text-sm text-slate-600">
          Investigation failures surface on the incident detail timeline and audit stream. This
          queue lists lifecycle states that require a human operator; it does not invent AI error
          rows.
        </p>
      </Panel>
    </div>
  );
}

/**
 * @param {{ title: string, empty: string, rows: object[] }} props
 */
function ReviewList({ title, empty, rows }) {
  return (
    <Panel title={title}>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">{empty}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="rounded border border-slate-100 p-2 text-sm">
              <div className="mb-1 flex flex-wrap gap-2">
                <SeverityBadge severity={row.severity} />
                <StatusBadge status={row.status} />
              </div>
              <Link className="font-medium font-semibold text-ops-ink underline decoration-[#c6f13a]/60 underline-offset-2" to={`/incidents/${row.id}`}>
                {row.summary || row.id}
              </Link>
              <p className="mt-1 font-mono text-[11px] text-slate-500">{row.serviceId}</p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
