import { toUtcIso } from '../../domain/value-objects/time.js';
import { createHttpJsonClient } from '../resilience/http-json.js';

/**
 * Deployment / GitOps controller history integration (not via OpenTelemetry).
 * @param {{
 *   baseUrl?: string,
 *   timeoutMs?: number,
 *   retryMax?: number,
 *   http?: { getJson: (url: string) => Promise<any> },
 * }} [options]
 * @returns {import('../../application/ports/out/change-event.js').ChangeEvent}
 */
export function createDeploymentChangeAdapter(options = {}) {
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
        `${options.baseUrl.replace(/\/$/, '')}/deployments` +
        `?service=${encodeURIComponent(query.service)}` +
        `&from=${encodeURIComponent(query.from)}` +
        `&to=${encodeURIComponent(query.to)}`;
      const payload = await http.getJson(url);
      const items = Array.isArray(payload) ? payload : payload?.deployments ?? [];
      return items.map((item, index) => ({
        id: String(item.id ?? `deploy-${index}`),
        service: query.service,
        type: 'DEPLOYMENT',
        timestamp: toUtcIso(item.timestamp ?? item.deployed_at ?? query.from),
        summary: String(item.summary ?? item.revision ?? 'deployment'),
        metadata: {
          configRevision: item.revision ?? item.config_revision,
          gitOpsOwner: item.gitops_owner ?? item.owner,
          controllerState: item.controller_state ?? item.controller,
          commitSha: item.commit_sha,
          sourcePayload: item,
        },
      }));
    },
  };
}
