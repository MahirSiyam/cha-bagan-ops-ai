import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';
import { RequireAuth } from '../../components/auth/RequireAuth.js';
import { useOperator } from '../../hooks/useOperator.js';
import { opsApi } from '../../services/ops-api.js';
import { PERMISSION_ROLES } from '../../lib/permissions.js';

export function SettingsPage() {
  return (
    <RequireAuth>
      <SettingsBody />
    </RequireAuth>
  );
}

function SettingsBody() {
  const { token, operator, email, role, can } = useOperator();
  const qc = useQueryClient();
  const [serviceId, setServiceId] = useState('');
  const [objective, setObjective] = useState('0.999');

  const servicesQuery = useQuery({
    queryKey: ['directory', 'services', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.services(token),
  });

  const serviceList = servicesQuery.data?.services ?? [];

  useEffect(() => {
    if (!serviceId && serviceList.length > 0) {
      setServiceId(String(serviceList[0].id));
    }
  }, [serviceId, serviceList]);

  const sloQuery = useQuery({
    queryKey: ['directory', 'slo', token, serviceId],
    enabled: Boolean(token) && Boolean(serviceId),
    queryFn: () => opsApi.sloConfigs(token, serviceId),
  });

  useEffect(() => {
    const cfg = sloQuery.data?.configs?.[0];
    if (cfg?.objective != null) {
      setObjective(String(cfg.objective));
    }
  }, [sloQuery.data]);

  const healthQuery = useQuery({
    queryKey: ['health', 'ready'],
    queryFn: () => opsApi.healthReady(),
    retry: 0,
  });

  const meQuery = useQuery({
    queryKey: ['directory', 'me', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.me(token),
  });

  const updateSlo = useMutation({
    mutationFn: () =>
      opsApi.updateSloConfig(token, {
        serviceId,
        objective: Number(objective),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['directory', 'slo'] }),
  });

  const profile = meQuery.data?.operator ?? meQuery.data ?? operator;

  return (
    <div>
      <PageHeader
        title="Settings"
        description="Operator profile, role permissions, SLO policies, and telemetry source configuration — all from Express APIs."
      />

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Profile" description="GET /api/directory/me">
          {meQuery.isLoading ? <StatePanel variant="loading" /> : null}
          {meQuery.isError ? (
            <StatePanel variant="error" message={meQuery.error.message} />
          ) : (
            <dl className="space-y-2 text-sm">
              <div>
                <dt className="ops-label">Display name</dt>
                <dd>{profile?.displayName ?? operator?.displayName ?? '—'}</dd>
              </div>
              <div>
                <dt className="ops-label">Email</dt>
                <dd>{profile?.email ?? email ?? '—'}</dd>
              </div>
              <div>
                <dt className="ops-label">Role</dt>
                <dd className="font-medium">{profile?.role ?? role ?? '—'}</dd>
              </div>
              <div>
                <dt className="ops-label">User ID</dt>
                <dd className="font-mono text-xs">
                  {profile?.userId ?? profile?.id ?? operator?.userId ?? '—'}
                </dd>
              </div>
            </dl>
          )}
        </Panel>

        <Panel title="Roles & permissions" description="UI mirror; server remains authoritative">
          {!can('MANAGE_OPERATORS') ? (
            <p className="mb-2 text-xs text-slate-500">
              Operator management is limited to ADMIN. Showing permission matrix for awareness.
            </p>
          ) : null}
          <div className="overflow-x-auto">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Permission</th>
                  <th>Roles</th>
                  <th>You</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(PERMISSION_ROLES).map(([perm, roles]) => (
                  <tr key={perm}>
                    <td className="font-mono text-xs">{perm}</td>
                    <td className="text-xs">{roles.join(', ')}</td>
                    <td>{can(/** @type {any} */ (perm)) ? 'yes' : 'no'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="SLO policies" description="Configs from GET /api/directory/slo-configs">
          {servicesQuery.isError ? (
            <StatePanel variant="degraded" message={servicesQuery.error.message} />
          ) : null}
          <div className="grid gap-2">
            <label className="text-sm">
              <span className="ops-label">Service (directory)</span>
              <select
                className="ops-input mt-1"
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
                disabled={servicesQuery.isLoading || serviceList.length === 0}
              >
                {serviceList.length === 0 ? (
                  <option value="">Loading services…</option>
                ) : (
                  serviceList.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name ?? svc.id}
                    </option>
                  ))
                )}
              </select>
            </label>
            <label className="text-sm">
              <span className="ops-label">Objective</span>
              <input
                className="ops-input mt-1"
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                placeholder="objective"
              />
            </label>
            <button
              type="button"
              className="ops-btn-primary"
              disabled={
                !can('UPDATE_SLO_CONFIGURATION') ||
                updateSlo.isPending ||
                !serviceId
              }
              onClick={() => updateSlo.mutate()}
            >
              Save SLO configuration
            </button>
            {updateSlo.isError ? (
              <p className="text-sm text-red-700">{updateSlo.error.message}</p>
            ) : null}
          </div>
          {sloQuery.isError ? (
            <div className="mt-3">
              <StatePanel variant="degraded" message={sloQuery.error.message} />
            </div>
          ) : (
            <ul className="mt-3 space-y-1 text-sm text-slate-600">
              {(sloQuery.data?.configs ?? []).map((c) => (
                <li key={c.id}>
                  {c.serviceId} v{c.version} · {c.objective}
                </li>
              ))}
              {!sloQuery.isLoading && (sloQuery.data?.configs ?? []).length === 0 ? (
                <li className="text-slate-500">No configs for this service yet.</li>
              ) : null}
            </ul>
          )}
        </Panel>

        <Panel title="Telemetry & platform">
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="ops-label">API readiness</dt>
              <dd>
                {healthQuery.isError
                  ? 'unreachable'
                  : healthQuery.data?.status ?? JSON.stringify(healthQuery.data)}
              </dd>
            </div>
            <div>
              <dt className="ops-label">Database (via API)</dt>
              <dd>
                {healthQuery.data?.dependencies?.database?.ok === true
                  ? 'reachable'
                  : healthQuery.data?.dependencies?.database?.detail ??
                    (healthQuery.isError ? 'unknown' : 'checking…')}
              </dd>
            </div>
            <div>
              <dt className="ops-label">VITE_API_BASE_URL</dt>
              <dd className="font-mono text-xs">
                {import.meta.env.VITE_API_BASE_URL || '(same-origin / Vite proxy)'}
              </dd>
            </div>
            <div>
              <dt className="ops-label">Supabase auth</dt>
              <dd>
                {import.meta.env.VITE_SUPABASE_URL
                  ? 'configured (Auth only — no browser DB)'
                  : 'not configured'}
              </dd>
            </div>
            <div>
              <dt className="ops-label">Database access</dt>
              <dd className="text-slate-600">
                Postgres is reachable only from Express. The dashboard never opens a DB
                connection and never reads operational tables from the browser.
              </dd>
            </div>
            <div>
              <dt className="ops-label">Safety configuration</dt>
              <dd className="text-slate-600">
                Guard policies are evaluated server-side during remediation safety checks. The
                frontend never reimplements them.
              </dd>
            </div>
          </dl>
        </Panel>
      </div>
    </div>
  );
}
