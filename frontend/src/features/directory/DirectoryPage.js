import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useAuthSession } from '../../hooks/useAuthSession.js';
import { apiFetch } from '../../services/api-client.js';

export function DirectoryPage() {
  const auth = useAuthSession();
  const token = auth.session?.access_token;

  const meQuery = useQuery({
    queryKey: ['directory', 'me', token],
    enabled: Boolean(token),
    queryFn: () => apiFetch('/api/directory/me', { accessToken: token }),
  });

  const servicesQuery = useQuery({
    queryKey: ['directory', 'services', token],
    enabled: Boolean(token),
    queryFn: () => apiFetch('/api/directory/services', { accessToken: token }),
  });

  const sloQuery = useQuery({
    queryKey: ['directory', 'slo', token],
    enabled: Boolean(token),
    queryFn: () => apiFetch('/api/directory/slo-configs', { accessToken: token }),
  });

  if (!auth.ready) {
    return <p className="text-sm text-canopy-700">Loading session…</p>;
  }

  if (!auth.session) {
    return (
      <p className="text-sm text-canopy-700">
        <Link className="underline" to="/login">
          Sign in
        </Link>{' '}
        to view the service directory.
      </p>
    );
  }

  return (
    <section className="space-y-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold text-canopy-900">Service directory</h1>
          <p className="mt-2 text-sm text-canopy-700">
            Read-only operational catalog via Express use cases (not direct browser DB access).
          </p>
        </div>
        <button
          type="button"
          className="text-sm text-canopy-700 underline"
          onClick={() => auth.signOut()}
        >
          Sign out
        </button>
      </div>

      <div className="space-y-2 text-sm text-canopy-700">
        <p>
          Operator:{' '}
          {meQuery.isLoading
            ? '…'
            : meQuery.isError
              ? meQuery.error.message
              : `${meQuery.data?.operator?.displayName} (${meQuery.data?.operator?.role})`}
        </p>
      </div>

      <div>
        <h2 className="mb-2 text-lg font-medium text-canopy-900">Services</h2>
        {servicesQuery.isLoading ? (
          <p className="text-sm">Loading…</p>
        ) : servicesQuery.isError ? (
          <p className="text-sm text-red-700">{servicesQuery.error.message}</p>
        ) : (
          <ul className="space-y-1 text-sm text-canopy-700">
            {servicesQuery.data?.services?.map((service) => (
              <li key={service.id}>
                {service.name} <span className="opacity-70">({service.id})</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h2 className="mb-2 text-lg font-medium text-canopy-900">Active SLO configs</h2>
        {sloQuery.isLoading ? (
          <p className="text-sm">Loading…</p>
        ) : sloQuery.isError ? (
          <p className="text-sm text-red-700">{sloQuery.error.message}</p>
        ) : (
          <ul className="space-y-1 text-sm text-canopy-700">
            {sloQuery.data?.configs?.map((config) => (
              <li key={config.id}>
                {config.serviceId} v{config.version} — objective {config.objective}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
