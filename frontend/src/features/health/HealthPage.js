import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { MetricTile } from '../../components/ui/MetricTile.js';
import { opsApi } from '../../services/ops-api.js';

export function HealthPage() {
  const liveQuery = useQuery({
    queryKey: ['health', 'live'],
    queryFn: () => opsApi.healthLive(),
    refetchInterval: 15_000,
  });
  const readyQuery = useQuery({
    queryKey: ['health', 'ready'],
    queryFn: () => opsApi.healthReady(),
    refetchInterval: 15_000,
    retry: 0,
  });

  return (
    <div>
      <PageHeader
        title="Platform Health"
        description="Express liveness and readiness. Incident history remains readable when monitored services are down."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <MetricTile
          label="Liveness"
          value={liveQuery.isError ? 'down' : liveQuery.data?.status ?? '…'}
          tone={liveQuery.isError ? 'danger' : 'ok'}
        />
        <MetricTile
          label="Readiness"
          value={
            readyQuery.isError
              ? 'not_ready'
              : readyQuery.data?.status ?? readyQuery.data?.ready ?? '…'
          }
          tone={readyQuery.isError ? 'warn' : 'ok'}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Live">
          {liveQuery.isLoading ? <StatePanel variant="loading" /> : null}
          {liveQuery.isError ? (
            <StatePanel variant="error" message={liveQuery.error.message} />
          ) : (
            <pre className="overflow-auto rounded bg-slate-50 p-3 text-xs">
              {JSON.stringify(liveQuery.data, null, 2)}
            </pre>
          )}
        </Panel>
        <Panel title="Ready">
          {readyQuery.isLoading ? <StatePanel variant="loading" /> : null}
          {readyQuery.isError ? (
            <StatePanel variant="degraded" message={readyQuery.error.message} />
          ) : (
            <pre className="overflow-auto rounded bg-slate-50 p-3 text-xs">
              {JSON.stringify(readyQuery.data, null, 2)}
            </pre>
          )}
        </Panel>
      </div>
    </div>
  );
}
