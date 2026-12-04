import { toUtcIso } from '../../domain/value-objects/time.js';
import { createHttpJsonClient } from '../resilience/http-json.js';

/**
 * Separate Git commit integration (not via OpenTelemetry).
 * Expects a lightweight commits API or local feed URL returning JSON array.
 *
 * @param {{
 *   baseUrl?: string,
 *   timeoutMs?: number,
 *   retryMax?: number,
 *   http?: { getJson: (url: string) => Promise<any> },
 * }} [options]
 * @returns {import('../../application/ports/out/change-event.js').ChangeEvent}
 */
export function createGitChangeAdapter(options = {}) {
  const http =
    options.http ??
    createHttpJsonClient({
      timeoutMs: options.timeoutMs,
      retryMax: options.retryMax,
    });

  return {
    async listChanges(query) {
      if (!options.baseUrl) {
        return [];
      }
      const url =
        `${options.baseUrl.replace(/\/$/, '')}/commits` +
        `?service=${encodeURIComponent(query.service)}` +
        `&from=${encodeURIComponent(query.from)}` +
        `&to=${encodeURIComponent(query.to)}`;
      const payload = await http.getJson(url);
      const items = Array.isArray(payload) ? payload : payload?.commits ?? [];
      return items.map((item, index) => ({
        id: String(item.id ?? item.sha ?? `git-${index}`),
        service: query.service,
        type: 'GIT_COMMIT',
        timestamp: toUtcIso(item.timestamp ?? item.committed_at ?? query.from),
        summary: String(item.message ?? item.summary ?? ''),
        metadata: {
          commitSha: item.sha ?? item.commit_sha,
          author: item.author,
          message: item.message,
          repository: item.repository,
          path: item.path,
          sourcePayload: item,
        },
      }));
    },
  };
}
