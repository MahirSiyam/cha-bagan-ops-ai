import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';

export function MeshPage() {
  return (
    <RequireAuth>
      <MeshBody />
    </RequireAuth>
  );
}

function MeshBody() {
  const { token } = useOperator();
  const [selected, setSelected] = useState(/** @type {string|null} */ (null));

  const topologyQuery = useQuery({
    queryKey: ['mesh', 'topology', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.meshTopology(token),
  });

  const directoryQuery = useQuery({
    queryKey: ['directory', 'services', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.services(token),
    retry: 0,
  });

  const services = topologyQuery.data?.services ?? [];
  const edges = topologyQuery.data?.edges ?? [];

  const layout = useMemo(() => layoutNodes(services, edges), [services, edges]);
  const selectedNode = services.find((s) => s.id === selected) ?? null;
  const ownership =
    directoryQuery.data?.services?.find((s) => s.id === selected) ?? null;

  if (topologyQuery.isLoading) return <StatePanel variant="loading" />;
  if (topologyQuery.isError) {
    return <StatePanel variant="error" message={topologyQuery.error.message} />;
  }

  return (
    <div>
      <PageHeader
        title="Service Mesh"
        description="Official dependency topology, ownership, and edge versus internal paths."
      />

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Panel title="Interactive dependency topology" description="Click a node for details.">
          <svg viewBox="0 0 640 360" className="h-auto w-full rounded border border-slate-100 bg-slate-50" role="img" aria-label="Service dependency graph">
            {layout.links.map((link) => (
              <line
                key={`${link.from}-${link.to}`}
                x1={link.x1}
                y1={link.y1}
                x2={link.x2}
                y2={link.y2}
                stroke="#94a3b8"
                strokeWidth="1.5"
                markerEnd="url(#arrow)"
              />
            ))}
            <defs>
              <marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6 Z" fill="#94a3b8" />
              </marker>
            </defs>
            {layout.nodes.map((node) => (
              <g
                key={node.id}
                transform={`translate(${node.x},${node.y})`}
                className="cursor-pointer"
                onClick={() => setSelected(node.id)}
              >
                <rect
                  x="-54"
                  y="-18"
                  width="108"
                  height="36"
                  rx="4"
                  fill={selected === node.id ? '#0f766e' : '#fff'}
                  stroke={node.onEdgePath ? '#0f766e' : '#64748b'}
                  strokeWidth="1.5"
                />
                <text
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize="10"
                  fill={selected === node.id ? '#fff' : '#0f172a'}
                  fontFamily="IBM Plex Sans, sans-serif"
                >
                  {node.id}
                </text>
              </g>
            ))}
          </svg>
          <p className="mt-2 text-xs text-slate-500">
            Teal border = edge path · slate border = internal
          </p>
        </Panel>

        <Panel title="Service health details">
          {!selectedNode ? (
            <p className="text-sm text-slate-500">Select a service node.</p>
          ) : (
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="ops-label">Service</dt>
                <dd className="font-medium">{selectedNode.name}</dd>
              </div>
              <div>
                <dt className="ops-label">ID</dt>
                <dd className="font-mono text-xs">{selectedNode.id}</dd>
              </div>
              <div>
                <dt className="ops-label">Team / ownership</dt>
                <dd>{selectedNode.teamId}</dd>
              </div>
              <div>
                <dt className="ops-label">Path class</dt>
                <dd>{selectedNode.onEdgePath ? 'Edge request path' : 'Internal path'}</dd>
              </div>
              <div>
                <dt className="ops-label">Directory record</dt>
                <dd>
                  {directoryQuery.isError
                    ? 'Directory unavailable (topology still readable)'
                    : ownership
                      ? `Active: ${String(ownership.active ?? true)}`
                      : 'Not present in live directory response'}
                </dd>
              </div>
              <div>
                <dt className="ops-label">Symptomatic vs causal</dt>
                <dd className="text-slate-600">
                  Classification is determined during investigation attribution — not inferred in
                  the mesh view.
                </dd>
              </div>
            </dl>
          )}
        </Panel>
      </div>
    </div>
  );
}

/**
 * @param {Array<{id:string,onEdgePath:boolean}>} services
 * @param {Array<{callerId:string,calleeId:string}>} edges
 */
function layoutNodes(services, edges) {
  const edgeServices = services.filter((s) => s.onEdgePath);
  const internal = services.filter((s) => !s.onEdgePath);
  /** @type {Record<string,{id:string,x:number,y:number,onEdgePath:boolean}>} */
  const positions = {};

  edgeServices.forEach((s, i) => {
    positions[s.id] = {
      id: s.id,
      onEdgePath: true,
      x: 90 + (i % 4) * 140,
      y: 70 + Math.floor(i / 4) * 90,
    };
  });
  internal.forEach((s, i) => {
    positions[s.id] = {
      id: s.id,
      onEdgePath: false,
      x: 120 + (i % 3) * 160,
      y: 240 + Math.floor(i / 3) * 70,
    };
  });

  const links = edges
    .filter((e) => positions[e.callerId] && positions[e.calleeId])
    .map((e) => ({
      from: e.callerId,
      to: e.calleeId,
      x1: positions[e.callerId].x,
      y1: positions[e.callerId].y,
      x2: positions[e.calleeId].x,
      y2: positions[e.calleeId].y,
    }));

  return { nodes: Object.values(positions), links };
}
