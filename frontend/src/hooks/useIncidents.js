import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { opsApi } from '../services/ops-api.js';
import { useOperator } from './useOperator.js';
import { ACTIVE_STATUSES } from '../lib/status.js';

/**
 * @param {{ status?: string, serviceId?: string, runId?: string, pollMs?: number }} [filters]
 */
export function useIncidents(filters = {}) {
  const { token, signedIn } = useOperator();
  return useQuery({
    queryKey: ['incidents', filters, token],
    enabled: signedIn && Boolean(token),
    queryFn: () => opsApi.listIncidents(token, filters),
    refetchInterval: filters.pollMs ?? false,
  });
}

export function useActiveIncidents(pollMs = 15_000) {
  const query = useIncidents({ pollMs });
  const incidents = (query.data?.incidents ?? []).filter((i) =>
    ACTIVE_STATUSES.includes(i.status),
  );
  return { ...query, incidents };
}

/**
 * @param {string|undefined} incidentId
 */
export function useIncidentHistory(incidentId) {
  const { token, signedIn } = useOperator();
  return useQuery({
    queryKey: ['incident-history', incidentId, token],
    enabled: signedIn && Boolean(token) && Boolean(incidentId),
    queryFn: () => opsApi.incidentHistory(token, /** @type {string} */ (incidentId)),
    refetchInterval: (q) => {
      const status = q.state.data?.incident?.status;
      if (!status || status === 'RESOLVED') return false;
      return 20_000;
    },
  });
}

export function useIncidentMutations(incidentId) {
  const { token } = useOperator();
  const qc = useQueryClient();

  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['incidents'] }),
      qc.invalidateQueries({ queryKey: ['incident-history', incidentId] }),
      qc.invalidateQueries({ queryKey: ['overview'] }),
    ]);
  };

  return {
    investigate: useMutation({
      mutationFn: (body) => opsApi.investigate(token, incidentId, body),
      onSuccess: invalidate,
    }),
    reviewAttribution: useMutation({
      mutationFn: (body) => opsApi.reviewAttribution(token, incidentId, body),
      onSuccess: invalidate,
    }),
    blastRadius: useMutation({
      mutationFn: (body) => opsApi.blastRadius(token, incidentId, body),
      onSuccess: invalidate,
    }),
    severity: useMutation({
      mutationFn: (body) => opsApi.severity(token, incidentId, body),
      onSuccess: invalidate,
    }),
    propose: useMutation({
      mutationFn: (body) => opsApi.proposeRemediation(token, incidentId, body),
      onSuccess: invalidate,
    }),
    verify: useMutation({
      mutationFn: (body) => opsApi.verify(token, incidentId, body),
      onSuccess: invalidate,
    }),
    close: useMutation({
      mutationFn: (body) => opsApi.close(token, incidentId, body),
      onSuccess: invalidate,
    }),
    reopen: useMutation({
      mutationFn: (body) => opsApi.reopen(token, incidentId, body),
      onSuccess: invalidate,
    }),
  };
}
