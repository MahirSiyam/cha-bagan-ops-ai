import { normalizeTraceEvidence } from '../../domain/engines/telemetry-normalizer.js';
import { toUtcIso } from '../../domain/value-objects/time.js';
import { createHttpJsonClient } from '../resilience/http-json.js';

/**
 * Live Tempo traces adapter (TraceQuery port).
 * @param {{
 *   baseUrl: string,
 *   timeoutMs?: number,
 *   retryMax?: number,
 *   http?: { getJson: (url: string) => Promise<any> },
 * }} options
 * @returns {import('../../application/ports/out/trace-query.js').TraceQuery}
 */
export function createTempoAdapter(options) {
  const http =
    options.http ??
    createHttpJsonClient({
      timeoutMs: options.timeoutMs,
      retryMax: options.retryMax,
    });
  const baseUrl = options.baseUrl.replace(/\/$/, '');

  return {
    async health() {
      const started = Date.now();
      try {
        // Tempo ready/echo — prefer /ready, fall back to empty search.
        try {
          await http.getJson(`${baseUrl}/ready`);
        } catch {
          await http.getJson(`${baseUrl}/api/search?limit=1`);
        }
        return {
          available: true,
          latencyMs: Date.now() - started,
          lastError: null,
        };
      } catch (error) {
        return {
          available: false,
          latencyMs: Date.now() - started,
          lastError: error instanceof Error ? error.message : String(error),
        };
      }
    },

    async query(request) {
      if (request.traceId) {
        const payload = await http.getJson(
          `${baseUrl}/api/traces/${encodeURIComponent(request.traceId)}`,
        );
        const spans = extractSpans(payload);
        const normalized = normalizeTraceEvidence({
          traceId: request.traceId,
          spans,
        });
        return { traceId: request.traceId, spans: normalized.spans };
      }

      const tags = request.service
        ? encodeURIComponent(`service.name=${request.service}`)
        : '';
      const url =
        `${baseUrl}/api/search?start=${Math.floor(new Date(request.from).getTime() / 1000)}` +
        `&end=${Math.floor(new Date(request.to).getTime() / 1000)}` +
        `&limit=${request.limit ?? 20}` +
        (tags ? `&tags=${tags}` : '');
      const search = await http.getJson(url);
      const traces = search?.traces ?? [];
      /** @type {import('../../application/ports/out/trace-query.js').SpanSummary[]} */
      const spans = [];
      let traceId;
      for (const trace of traces.slice(0, request.limit ?? 20)) {
        traceId = trace.traceID ?? trace.traceId ?? traceId;
        if (!traceId) continue;
        try {
          const detail = await http.getJson(
            `${baseUrl}/api/traces/${encodeURIComponent(traceId)}`,
          );
          spans.push(...extractSpans(detail));
        } catch {
          // skip unreachable trace detail; search hit still counted as soft miss
        }
      }

      const normalized = normalizeTraceEvidence({ traceId, spans });
      return { traceId, spans: normalized.spans };
    },
  };
}

/**
 * @param {any} payload
 * @returns {Array<Record<string, unknown>>}
 */
function extractSpans(payload) {
  const batches = payload?.batches ?? payload?.resourceSpans ?? [];
  /** @type {Array<Record<string, unknown>>} */
  const spans = [];
  for (const batch of batches) {
    const service =
      batch?.resource?.attributes?.find?.((a) => a.key === 'service.name')
        ?.value?.stringValue ??
      batch?.resource?.service?.name ??
      'unknown';
    const scopeSpans = batch.scopeSpans ?? batch.instrumentationLibrarySpans ?? [];
    for (const scope of scopeSpans) {
      for (const span of scope.spans ?? []) {
        const startNano = Number(span.startTimeUnixNano ?? 0);
        const endNano = Number(span.endTimeUnixNano ?? startNano);
        spans.push({
          spanId: span.spanId,
          parentSpanId: span.parentSpanId,
          name: span.name,
          service,
          startTime: toUtcIso(startNano / 1e6),
          durationMs: Math.max(0, (endNano - startNano) / 1e6),
          status: span.status?.code ?? span.status,
        });
      }
    }
  }
  return spans;
}
