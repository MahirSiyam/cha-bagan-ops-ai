import { apiFetch } from './api-client.js';

/**
 * @param {string|undefined} token
 * @param {string} path
 * @param {object} [init]
 */
function authed(token, path, init = {}) {
  return apiFetch(path, { ...init, accessToken: token });
}

export const opsApi = {
  overview: (token) => authed(token, '/api/overview'),
  pollStatus: (token, runId) =>
    authed(
      token,
      runId
        ? `/api/telemetry/poll/status?runId=${encodeURIComponent(runId)}`
        : '/api/telemetry/poll/status',
    ),
  incidentDetections: (token, incidentId) =>
    authed(token, `/api/incidents/${encodeURIComponent(incidentId)}/detections`),
  healthLive: () => apiFetch('/api/health/live'),
  healthReady: () => apiFetch('/api/health/ready'),

  telemetryHealth: (token) => authed(token, '/api/v1/telemetry/health'),
  telemetrySources: (token) => authed(token, '/api/v1/telemetry/sources'),
  telemetryQuality: (token) => authed(token, '/api/v1/telemetry/quality'),
  telemetryGaps: (token, params = {}) => {
    const q = new URLSearchParams();
    if (params.runId) q.set('runId', params.runId);
    if (params.source) q.set('source', params.source);
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return authed(token, `/api/v1/telemetry/gaps${qs ? `?${qs}` : ''}`);
  },
  telemetryCollectionRuns: (token, limit) =>
    authed(
      token,
      limit
        ? `/api/v1/telemetry/collection-runs?limit=${encodeURIComponent(String(limit))}`
        : '/api/v1/telemetry/collection-runs',
    ),
  telemetryQualityEvents: (token, params = {}) => {
    const q = new URLSearchParams();
    if (params.code) q.set('code', params.code);
    if (params.runId) q.set('runId', params.runId);
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return authed(token, `/api/v1/telemetry/quality-events${qs ? `?${qs}` : ''}`);
  },
  telemetryInjectFault: (token, fault, body = {}) =>
    authed(token, `/api/v1/telemetry/faults/${encodeURIComponent(fault)}`, {
      method: 'POST',
      body,
    }),

  me: (token) => authed(token, '/api/directory/me'),
  services: (token) => authed(token, '/api/directory/services'),
  sloConfigs: (token, serviceId) =>
    authed(
      token,
      serviceId
        ? `/api/directory/slo-configs?serviceId=${encodeURIComponent(serviceId)}`
        : '/api/directory/slo-configs',
    ),

  meshTopology: (token) => authed(token, '/api/mesh/topology'),

  listIncidents: (token, params = {}) => {
    const q = new URLSearchParams();
    if (params.status) q.set('status', params.status);
    if (params.serviceId) q.set('serviceId', params.serviceId);
    if (params.runId) q.set('runId', params.runId);
    const qs = q.toString();
    return authed(token, `/api/incidents${qs ? `?${qs}` : ''}`);
  },

  incidentHistory: (token, incidentId) =>
    authed(token, `/api/incidents/${encodeURIComponent(incidentId)}/history`),

  incidentAudit: (token, incidentId) =>
    authed(token, `/api/incidents/${encodeURIComponent(incidentId)}/audit`),

  investigate: (token, incidentId, body = {}) =>
    authed(token, `/api/incidents/${encodeURIComponent(incidentId)}/investigate`, {
      method: 'POST',
      body,
    }),

  reviewAttribution: (token, incidentId, body) =>
    authed(
      token,
      `/api/incidents/${encodeURIComponent(incidentId)}/review-attribution`,
      { method: 'POST', body },
    ),

  blastRadius: (token, incidentId, body = {}) =>
    authed(token, `/api/incidents/${encodeURIComponent(incidentId)}/blast-radius`, {
      method: 'POST',
      body,
    }),

  severity: (token, incidentId, body = {}) =>
    authed(token, `/api/incidents/${encodeURIComponent(incidentId)}/severity`, {
      method: 'POST',
      body,
    }),

  proposeRemediation: (token, incidentId, body = {}) =>
    authed(
      token,
      `/api/incidents/${encodeURIComponent(incidentId)}/propose-remediation`,
      { method: 'POST', body },
    ),

  verify: (token, incidentId, body = {}) =>
    authed(token, `/api/incidents/${encodeURIComponent(incidentId)}/verify`, {
      method: 'POST',
      body,
    }),

  close: (token, incidentId, body) =>
    authed(token, `/api/incidents/${encodeURIComponent(incidentId)}/close`, {
      method: 'POST',
      body,
    }),

  reopen: (token, incidentId, body) =>
    authed(token, `/api/incidents/${encodeURIComponent(incidentId)}/reopen`, {
      method: 'POST',
      body,
    }),

  evaluateSafety: (token, body) =>
    authed(token, '/api/remediation/evaluate-safety', { method: 'POST', body }),
  approve: (token, body) =>
    authed(token, '/api/remediation/approve', { method: 'POST', body }),
  reject: (token, body) =>
    authed(token, '/api/remediation/reject', { method: 'POST', body }),
  editPlan: (token, body) =>
    authed(token, '/api/remediation/edit-plan', { method: 'POST', body }),
  execute: (token, body) =>
    authed(token, '/api/remediation/execute', { method: 'POST', body }),
  replayAction: (token, body) =>
    authed(token, '/api/remediation/replay-action', { method: 'POST', body }),

  evaluateSli: (token, body) =>
    authed(token, '/api/slo/evaluate-sli', { method: 'POST', body }),
  evaluateBurnRate: (token, body) =>
    authed(token, '/api/slo/evaluate-burn-rate', { method: 'POST', body }),
  errorBudget: (token, body) =>
    authed(token, '/api/slo/error-budget', { method: 'POST', body }),
  detectAnomaly: (token, body) =>
    authed(token, '/api/slo/detect-anomaly', { method: 'POST', body }),
  updateSloConfig: (token, body) =>
    authed(token, '/api/slo/update-config', { method: 'POST', body }),
  listSloEvaluations: (token, runId) =>
    authed(token, `/api/slo/evaluations?runId=${encodeURIComponent(runId)}`),

  /** R8 advanced SLO APIs */
  listV1Slo: (token, params = {}) => {
    const q = new URLSearchParams();
    if (params.serviceId) q.set('serviceId', params.serviceId);
    if (params.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return authed(token, `/api/v1/slo${qs ? `?${qs}` : ''}`);
  },
  evaluateHistoricalSlo: (token, body) =>
    authed(token, '/api/v1/slo/evaluate-historical', { method: 'POST', body }),
  getSloCoverage: (token, id) =>
    authed(token, `/api/v1/slo/${encodeURIComponent(id)}/coverage`),
  getSloLatency: (token, id) =>
    authed(token, `/api/v1/slo/${encodeURIComponent(id)}/latency`),
  getSloTimeslices: (token, id) =>
    authed(token, `/api/v1/slo/${encodeURIComponent(id)}/timeslices`),
  getSloBurnRates: (token, id) =>
    authed(token, `/api/v1/slo/${encodeURIComponent(id)}/burn-rates`),
  exportSlo: (token, id, format = 'json') =>
    authed(token, `/api/v1/slo/${encodeURIComponent(id)}/export?format=${format}`),
  patchSlo: (token, id, body) =>
    authed(token, `/api/v1/slo/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  listMerchants: (token) => authed(token, '/api/v1/merchants'),
  getMerchantSlo: (token, id) =>
    authed(token, `/api/v1/merchants/${encodeURIComponent(id)}/slo`),
  listSloAlerts: (token, params = {}) => {
    const q = new URLSearchParams();
    if (params.status) q.set('status', params.status);
    if (params.serviceId) q.set('serviceId', params.serviceId);
    if (params.merchantId) q.set('merchantId', params.merchantId);
    const qs = q.toString();
    return authed(token, `/api/v1/alerts${qs ? `?${qs}` : ''}`);
  },

  retrieveEvidence: (token, runId, params = {}) => {
    const q = new URLSearchParams();
    if (params.kind) q.set('kind', params.kind);
    if (params.serviceId) q.set('serviceId', params.serviceId);
    if (params.includeObservations === false) q.set('includeObservations', 'false');
    const qs = q.toString();
    return authed(
      token,
      `/api/telemetry/runs/${encodeURIComponent(runId)}/evidence${qs ? `?${qs}` : ''}`,
    );
  },

  /** R9 — query-driven evidence correlation for an incident. */
  correlateIncidentEvidence: (token, incidentId, body = {}) =>
    authed(token, `/api/v1/incidents/${encodeURIComponent(incidentId)}/correlate`, {
      method: 'POST',
      body,
    }),

  getIncidentEvidenceSummary: (token, incidentId) =>
    authed(token, `/api/v1/incidents/${encodeURIComponent(incidentId)}/evidence`),

  getIncidentEvidenceGraph: (token, incidentId) =>
    authed(token, `/api/v1/incidents/${encodeURIComponent(incidentId)}/evidence/graph`),

  getIncidentEvidenceGaps: (token, incidentId) =>
    authed(token, `/api/v1/incidents/${encodeURIComponent(incidentId)}/evidence/gaps`),

  getIncidentEvidenceBundles: (token, incidentId) =>
    authed(token, `/api/v1/incidents/${encodeURIComponent(incidentId)}/evidence/bundles`),

  getIncidentEvidenceQueries: (token, incidentId) =>
    authed(token, `/api/v1/incidents/${encodeURIComponent(incidentId)}/evidence/queries`),

  getEvidenceQuery: (token, queryId) =>
    authed(token, `/api/v1/evidence/queries/${encodeURIComponent(queryId)}`),

  getEvidenceProvenance: (token, evidenceId) =>
    authed(token, `/api/v1/evidence/${encodeURIComponent(evidenceId)}/provenance`),

  collectObservations: (token, body) =>
    authed(token, '/api/telemetry/collect', { method: 'POST', body }),

  replayFixture: (token, body) =>
    authed(token, '/api/telemetry/replay', { method: 'POST', body }),
};
