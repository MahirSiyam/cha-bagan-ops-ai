import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { LiveMonitoringView } from './LiveMonitoringPanel.js';

const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();

const baseStatus = (over = {}) => ({
  worker: {
    enabled: true, running: true, mode: 'live', intervalMs: 15000, queryWindowMs: 60000,
    autoDetectionEnabled: true, autoInvestigationEnabled: true, runId: 'run-1',
    lastPollAt: iso(-5000), lastSuccessfulPollAt: iso(-5000), lastDetectionAt: iso(-5000), nextPollAt: iso(10000),
  },
  sources: [
    { source: 'PROMETHEUS', status: 'UP', lastSuccessAt: iso(-5000), latencyMs: 12, lastError: null, consecutiveFailures: 0 },
    { source: 'LOKI', status: 'UP', lastSuccessAt: iso(-5000), latencyMs: 8, lastError: null, consecutiveFailures: 0 },
  ],
  totals: { logEntries: 10, observationsStored: 5 },
  services: [],
  recentExecutions: [],
  activeIncidents: [],
  ...over,
});

const html = (props) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <LiveMonitoringView {...props} />
    </MemoryRouter>,
  );

describe('LiveMonitoringView', () => {
  it('shows an explicit error (never a success state) when the status API is unreachable', () => {
    const out = html({ error: new Error('network down') });
    expect(out).toContain('Live monitoring status unavailable');
    expect(out).toContain('network down');
    expect(out).not.toContain('Running');
  });

  it('shows a loading state', () => {
    expect(html({ isLoading: true })).toContain('Reading poll worker status');
  });

  it('says autonomous detection is off when the worker is disabled', () => {
    const data = baseStatus({ worker: { ...baseStatus().worker, enabled: false, running: false } });
    const out = html({ data });
    expect(out).toContain('Autonomous detection is off');
    expect(out).not.toContain('Running');
  });

  it('shows worker, source health, incident and counts from the API', () => {
    const data = baseStatus({
      services: [
        {
          serviceId: 'payments-api', status: 'SUCCEEDED', finishedAt: iso(-3000), metricSeries: 3, logEntries: 10,
          detection: { outcome: 'EVALUATED', incidentCreated: true }, warnings: [],
        },
      ],
      activeIncidents: [
        { id: 'inc-1', serviceId: 'payments-api', status: 'DETECTED', summary: 'payments-api SLO breach', detectedAt: iso(-3000) },
      ],
    });
    const out = html({ data });
    expect(out).toContain('Running');
    expect(out).toContain('Prometheus');
    expect(out).toContain('Loki');
    expect(out).toContain('Incident created');
    expect(out).toContain('payments-api SLO breach');
    expect(out).toContain('/incidents/inc-1');
  });

  it('surfaces a DOWN source, its error and insufficient-evidence warnings', () => {
    const data = baseStatus({
      sources: [
        { source: 'PROMETHEUS', status: 'DOWN', lastSuccessAt: null, latencyMs: null, lastError: 'ECONNREFUSED', consecutiveFailures: 3 },
        { source: 'LOKI', status: 'UP', lastSuccessAt: iso(-1000), latencyMs: 5, lastError: null, consecutiveFailures: 0 },
      ],
      services: [
        {
          serviceId: 'payments-api', status: 'INSUFFICIENT_EVIDENCE', finishedAt: iso(-1000), metricSeries: 0, logEntries: 4,
          detection: { outcome: 'INSUFFICIENT_EVIDENCE', insufficient: { code: 'NO_DATA', reasons: ['No request series returned'] } },
          warnings: ['prometheus: ECONNREFUSED'],
        },
      ],
    });
    const out = html({ data });
    expect(out).toContain('DOWN');
    expect(out).toContain('ECONNREFUSED');
    expect(out).toContain('3 consecutive failures');
    expect(out).toContain('Insufficient evidence (NO_DATA)');
    expect(out).toContain('insufficient evidence — No request series returned');
  });

  it('warns when telemetry mode is not live and when the worker is not running here', () => {
    const fixture = html({ data: baseStatus({ worker: { ...baseStatus().worker, mode: 'fixture' } }) });
    expect(fixture).toContain('Telemetry mode is not live');
    const stopped = html({ data: baseStatus({ worker: { ...baseStatus().worker, running: false } }) });
    expect(stopped).toContain('Poll worker not running in this API process');
  });
});
