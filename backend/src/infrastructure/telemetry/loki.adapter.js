import { normalizeLogEvidence } from '../../domain/engines/telemetry-normalizer.js';
import { toUtcIso } from '../../domain/value-objects/time.js';
import { createHttpJsonClient } from '../resilience/http-json.js';

/**
 * Live Loki logs adapter (LogQuery port).
 * @param {{
 *   baseUrl: string,
 *   timeoutMs?: number,
 *   retryMax?: number,
 *   http?: { getJson: (url: string) => Promise<any> },
 * }} options
 * @returns {import('../../application/ports/out/log-query.js').LogQuery}
 */
export function createLokiAdapter(options) {
  const http =
    options.http ??
    createHttpJsonClient({
      timeoutMs: options.timeoutMs,
      retryMax: options.retryMax,
    });
  const baseUrl = options.baseUrl.replace(/\/$/, '');

  return {
    async query(request) {
      const logql =
        request.query ??
        `{service="${request.service}"}`;
      const url =
        `${baseUrl}/loki/api/v1/query_range?query=${encodeURIComponent(logql)}` +
        `&start=${encodeURIComponent(String(new Date(request.from).getTime() * 1e6))}` +
        `&end=${encodeURIComponent(String(new Date(request.to).getTime() * 1e6))}` +
        `&limit=${encodeURIComponent(String(request.limit ?? 200))}`;

      const payload = await http.getJson(url);
      const streams = payload?.data?.result ?? [];
      /** @type {import('../../application/ports/out/log-query.js').LogEntry[]} */
      const entries = [];
      for (const stream of streams) {
        for (const [tsNs, line] of stream.values ?? []) {
          let fields = {};
          let message = String(line);
          try {
            const parsed = JSON.parse(line);
            if (parsed && typeof parsed === 'object') {
              fields = parsed;
              message = String(parsed.message ?? parsed.msg ?? line);
            }
          } catch {
            // plain text log line
          }
          entries.push({
            timestamp: toUtcIso(Number(tsNs) / 1e6),
            level: String(fields.level ?? stream.stream?.level ?? 'info'),
            message,
            fields,
          });
        }
      }

      const normalized = normalizeLogEvidence({ entries });
      return { entries: normalized.entries };
    },
  };
}
