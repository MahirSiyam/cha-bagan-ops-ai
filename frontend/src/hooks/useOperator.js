import { useQuery } from '@tanstack/react-query';
import { useAuthSession } from './useAuthSession.js';
import { opsApi } from '../services/ops-api.js';
import { roleHasPermission } from '../lib/permissions.js';

/**
 * Authenticated operator profile + permission helpers.
 */
export function useOperator() {
  const auth = useAuthSession();
  const token = auth.session?.access_token;

  const meQuery = useQuery({
    queryKey: ['directory', 'me', token],
    enabled: Boolean(token),
    queryFn: () => opsApi.me(token),
    staleTime: 60_000,
  });

  const role = meQuery.data?.operator?.role ?? null;
  const operatorId = meQuery.data?.operator?.userId ?? null;

  return {
    auth,
    token,
    ready: auth.ready,
    signedIn: Boolean(auth.session),
    meQuery,
    operator: meQuery.data?.operator ?? null,
    email: meQuery.data?.email ?? null,
    role,
    operatorId,
    /**
     * @param {import('../lib/permissions.js').Permission} permission
     */
    can(permission) {
      return roleHasPermission(role, permission);
    },
  };
}
