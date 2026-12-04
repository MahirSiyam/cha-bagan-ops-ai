import { normalizeLogEvidence } from '../../domain/engines/telemetry-normalizer.js';
import { canonicalizeLogFields } from '../../domain/engines/log-request-normalizer.js';
import { redactText } from '../../domain/engines/telemetry-redaction.js';
import { toUtcIso } from '../../domain/value-objects/time.js';
import { createHttpJsonClient } from '../resilience/http-json.js';

/**
 * Loki log schema contract (configurable; see docs/telemetry-architecture.md).
 * @typedef {object} LokiSchema
 * @property {string} serviceLabel   stream label holding the service id (OTLP ingestion: service_name)
 * @property {string} statusField    JSON field that identifies a request record
 * @property {number} pageLimit      lines per page (<= Loki max_entries_limit_per_query)
 * @property {number} maxPages       hard bound on pages per query
 */

/** @type {LokiSchema} */
export const DEFAULT_LOKI_SCHEMA = Object.freeze({
  serviceLabel: 'service_name',
  statusField: 'status_code',
  pageLimit: 1000,
  maxPages: 10,
});

const IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/** @param {string} value */
function escapeLogQlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

/**
 * Live Loki logs adapter (LogQuery port).
 * @param {{
 *   baseUrl: string,
 *   timeoutMs?: number,
 *   retryMax?: number,
 *   http?: { getJson: (url: string) => Promise<any> },
 *   schema?: Partial<LokiSchema>,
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
  const schema = { ...DEFAULT_LOKI_SCHEMA, ...(options.schema ?? {}) };
  if (!IDENT.test(schema.serviceLabel) || !IDENT.test(schema.statusField)) {
    throw new Error('Invalid Loki label/field name in configuration');
  }
  const pageLimit = Math.max(1, Math.min(5000, Math.floor(schema.pageLimit)));
  const maxPages = Math.max(1, Math.floor(schema.maxPages));

  /** @param {string} iso */
  const toNs = (iso) => BigInt(new Date(iso).getTime()) * 1_000_000n;

  /**
   * @param {string} logql
   * @param {bigint} startNs
   * @param {bigint} endNs
   * @param {number} limit
   */
  const fetchPage = async (logql, startNs, endNs, limit) => {
    const url =
      `${baseUrl}/loki/api/v1/query_range?query=${encodeURIComponent(logql)}` +
      `&start=${encodeURIComponent(startNs.toString())}` +
      `&end=${encodeURIComponent(endNs.toString())}` +
      `&limit=${limit}&direction=forward`;
    const payload = await http.getJson(url);
    if (payload?.status && payload.status !== 'success') {
      throw new Error(`Loki query failed: ${payload?.error ?? payload.status}`);
    }
    return /** @type {Array<{ stream?: Record<string,string>, values?: Array<[string,string]> }>} */ (
      payload?.data?.result ?? []
    );
  };

  return {
    async query(request) {
      const logql =
        request.query ??
        `{${schema.serviceLabel}="${escapeLogQlString(request.service)}"}`;
      const streams = await fetchPage(
        logql,
        toNs(request.from),
        toNs(request.to),
        Math.min(pageLimit, request.limit ?? 200),
      );
      /** @type {import('../../application/ports/out/log-query.js').LogEntry[]} */
      const entries = [];
      for (const stream of streams) {
        for (const [tsNs, line] of stream.values ?? []) {
          let fields = {};
          let message = redactText(String(line));
          try {
            const parsed = JSON.parse(line);
            if (parsed && typeof parsed === 'object') {
              // Allow-listed, redacted fields only; the raw parsed object is never stored.
              fields = canonicalizeLogFields(/** @type {Record<string, unknown>} */ (parsed));
              message = redactText(String(parsed.error_message ?? parsed.message ?? parsed.msg ?? line));
            }
          } catch {
            // plain text log line: kept (redacted) as message only
          }
          entries.push({
            timestamp: toUtcIso(Number(BigInt(tsNs) / 1_000_000n)),
            level: String(/** @type {any} */ (fields).level ?? stream.stream?.level ?? 'info'),
            message,
            fields,
          });
        }
      }

      const normalized = normalizeLogEvidence({ entries });
      return { entries: normalized.entries };
    },

    async queryRequests(request) {
      const logql =
        `{${schema.serviceLabel}="${escapeLogQlString(request.service)}"}` +
        ` | json | ${schema.statusField} != ""`;
      const endNs = toNs(request.to);
      let startNs = toNs(request.from);

      /** @type {Map<string, import('../../application/ports/out/log-query.js').RequestLogEntry>} */
      const unique = new Map();
      let pages = 0;
      let malformed = 0;
      let truncated = false;

      while (pages < maxPages) {
        const streams = await fetchPage(logql, startNs, endNs, pageLimit);
        pages += 1;

        /** @type {Array<{ tsNs: string, line: string, labels: Record<string,string> }>} */
        const lines = [];
        for (const stream of streams) {
          for (const [tsNs, line] of stream.values ?? []) {
            lines.push({ tsNs, line, labels: stream.stream ?? {} });
          }
        }
        lines.sort((a, b) => (BigInt(a.tsNs) < BigInt(b.tsNs) ? -1 : BigInt(a.tsNs) > BigInt(b.tsNs) ? 1 : 0));

        for (const { tsNs, line, labels } of lines) {
          const key = `${tsNs}|${JSON.stringify(labels)}|${line}`;
          if (unique.has(key)) continue; // page boundary / overlap duplicate
          let parsed;
          try {
            parsed = JSON.parse(line);
          } catch {
            malformed += 1;
            continue;
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            malformed += 1;
            continue;
          }
          const fields = canonicalizeLogFields(/** @type {Record<string, unknown>} */ (parsed));
          unique.set(key, {
            timestamp: toUtcIso(Number(BigInt(tsNs) / 1_000_000n)),
            tsNs,
            message: redactText(String(fields.error_message ?? '')),
            fields,
            // `| json` promotes every JSON field to a stream label; keep only the indexed
            // stream selector so unvetted fields never travel past the adapter.
            streamLabels: Object.fromEntries(
              Object.entries(labels).filter(([name]) => name === schema.serviceLabel),
            ),
          });
        }

        if (lines.length < pageLimit) break; // last page
        // Full page: continue from the newest timestamp (inclusive; duplicates are skipped by key).
        const newest = BigInt(lines[lines.length - 1].tsNs);
        if (newest <= startNs && pages > 1) {
          truncated = true; // a single timestamp holds more than a page; cannot advance safely
          break;
        }
        startNs = newest;
        if (pages >= maxPages) truncated = true;
      }

      const entries = [...unique.values()];
      return {
        entries,
        truncated,
        lastTimestamp: entries.length > 0 ? entries[entries.length - 1].timestamp : null,
        pages,
        malformed,
        query: logql,
      };
    },

    async health() {
      const started = Date.now();
      try {
        const payload = await http.getJson(`${baseUrl}/loki/api/v1/labels`);
        if (payload?.status !== 'success') throw new Error('unexpected Loki response');
        return { status: 'UP', latencyMs: Date.now() - started, error: null };
      } catch (error) {
        return {
          status: 'DOWN',
          latencyMs: Date.now() - started,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  };
}
