import {
  allowsAttribution,
  classifyPlatformCollectionState,
  classifySourceStatus,
} from '../../domain/engines/telemetry-quality-policy.js';

/**
 * Probe Collector + Prometheus + Loki + Tempo and persist a health snapshot.
 *
 * @param {{
 *   collectorHealth: import('../ports/out/collector-health.js').CollectorHealthPort,
 *   metricsQuery: { health?: () => Promise<{ available: boolean, latencyMs?: number|null, lastError?: string|null }> },
 *   logQuery: { health?: () => Promise<{ available: boolean, latencyMs?: number|null, lastError?: string|null }> },
 *   traceQuery: { health?: () => Promise<{ available: boolean, latencyMs?: number|null, lastError?: string|null }> },
 *   telemetryHealth: import('../ports/out/telemetry-health.js').TelemetryHealthRepository,
 *   clock: import('../ports/out/clock.js').Clock,
 *   freshnessMs?: number,
 *   recoveringWindowMs?: number,
 * }} deps
 */
export function createAssessTelemetryHealth(deps) {
  /** @type {string|null} */
  let recoveringSince = null;
  /** @type {string|null} */
  let outageStartedAt = null;

  return async function assessTelemetryHealth() {
    const nowIso = deps.clock.nowIso();
    const [collectorRaw, prom, loki, tempo] = await Promise.all([
      deps.collectorHealth.probe().then(normalizeProbeResult).catch((error) =>
        normalizeProbeResult({
          available: false,
          lastError: error instanceof Error ? error.message : String(error ?? 'collector probe failed'),
        }),
      ),
      probe(deps.metricsQuery),
      probe(deps.logQuery),
      probe(deps.traceQuery),
    ]);

    const sources = [
      toProbe('collector', 'COLLECTOR', collectorRaw, nowIso, deps.freshnessMs),
      toProbe('prometheus', 'PROMETHEUS', prom, nowIso, deps.freshnessMs),
      toProbe('loki', 'LOKI', loki, nowIso, deps.freshnessMs),
      toProbe('tempo', 'TEMPO', tempo, nowIso, deps.freshnessMs),
    ];

    const collectorDown = sources[0].status === 'UNAVAILABLE';
    if (collectorDown && !outageStartedAt) outageStartedAt = nowIso;
    if (!collectorDown && outageStartedAt) {
      recoveringSince = nowIso;
      outageStartedAt = null;
    }
    if (
      recoveringSince &&
      sources.every((s) => s.status === 'HEALTHY') &&
      Date.parse(nowIso) - Date.parse(recoveringSince) >= (deps.recoveringWindowMs ?? 120_000)
    ) {
      recoveringSince = null;
    }

    const platform = classifyPlatformCollectionState({
      collector: sources[0].status,
      prometheus: sources[1].status,
      loki: sources[2].status,
      tempo: sources[3].status,
      recoveringSince,
      nowIso,
      recoveringWindowMs: deps.recoveringWindowMs,
    });

    const lagMs = maxLag(sources);
    const attributionAllowed = allowsAttribution(platform.state, {
      requireTraces: sources[3].status !== 'HEALTHY',
    });

    const snapshot = await deps.telemetryHealth.saveSnapshot({
      capturedAt: nowIso,
      platformState: platform.state,
      sources,
      freshness: {
        collector: sources[0].lastSuccessAt,
        prometheus: sources[1].lastSuccessAt,
        loki: sources[2].lastSuccessAt,
        tempo: sources[3].lastSuccessAt,
      },
      lagMs,
      attributionAllowed,
      recoveringSince,
      reasons: platform.reasons,
      details: {
        outageStartedAt,
        reasons: platform.reasons,
      },
    });

    await deps.telemetryHealth.saveCollectionRun({
      startedAt: nowIso,
      finishedAt: nowIso,
      platformState: platform.state,
      collectorStatus: sources[0].status,
      prometheusStatus: sources[1].status,
      lokiStatus: sources[2].status,
      tempoStatus: sources[3].status,
      reasons: platform.reasons,
      notes: collectorDown
        ? 'Collector unavailable — platform DEGRADED; prior observations preserved'
        : null,
    });

    return snapshot;
  };
}

/**
 * Normalize adapter health payloads.
 * Live Prom/Loki historically return `{ status:'UP'|'DOWN', error }`;
 * Collector/Tempo return `{ available, lastError }`.
 * @param {any} raw
 */
function normalizeProbeResult(raw) {
  if (!raw || typeof raw !== 'object') {
    return { available: false, latencyMs: null, lastError: 'empty health payload', checkedAt: null };
  }
  const available =
    typeof raw.available === 'boolean'
      ? raw.available
      : String(raw.status ?? '').toUpperCase() === 'UP' ||
        String(raw.status ?? '').toUpperCase() === 'HEALTHY';
  return {
    available,
    latencyMs: raw.latencyMs ?? null,
    lastError: raw.lastError ?? raw.error ?? null,
    checkedAt: raw.checkedAt ?? null,
  };
}

/**
 * @param {{ health?: () => Promise<any> }} port
 */
async function probe(port) {
  if (!port?.health) {
    return { available: false, latencyMs: null, lastError: 'health() not implemented', checkedAt: null };
  }
  try {
    return normalizeProbeResult(await port.health());
  } catch (error) {
    return {
      available: false,
      latencyMs: null,
      lastError: error instanceof Error ? error.message || error.name : String(error ?? 'probe failed'),
      checkedAt: null,
    };
  }
}

/**
 * @param {string} id
 * @param {'COLLECTOR'|'PROMETHEUS'|'LOKI'|'TEMPO'} kind
 * @param {{ available: boolean, latencyMs?: number|null, lastError?: string|null, checkedAt?: string|null }} probeResult
 * @param {string} nowIso
 * @param {number|undefined} freshnessMs
 */
function toProbe(id, kind, probeResult, nowIso, freshnessMs) {
  const lastSuccessAt = probeResult.available ? (probeResult.checkedAt ?? nowIso) : null;
  const status = classifySourceStatus(
    {
      source: id,
      available: Boolean(probeResult.available),
      lastSuccessAt,
      lagMs: null,
      lastError: probeResult.lastError ?? null,
    },
    nowIso,
    { freshnessMs },
  );
  return {
    id,
    kind,
    status,
    lastSuccessAt,
    lastCheckedAt: probeResult.checkedAt ?? nowIso,
    lastError: probeResult.lastError ?? null,
    lagMs: lastSuccessAt ? Math.max(0, Date.parse(nowIso) - Date.parse(lastSuccessAt)) : null,
    latencyMs: probeResult.latencyMs ?? null,
  };
}

/** @param {Array<{ lagMs: number|null }>} sources */
function maxLag(sources) {
  const lags = sources.map((s) => s.lagMs).filter((n) => n != null);
  if (!lags.length) return null;
  return Math.max(...lags);
}
