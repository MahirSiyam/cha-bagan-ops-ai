/**
 * Probe OpenTelemetry Collector health_check extension.
 * Uses a direct fetch (no shared query circuit) so recovery is detectable.
 *
 * @param {{
 *   baseUrl: string,
 *   timeoutMs?: number,
 *   clock: { nowIso: () => string },
 * }} options
 * @returns {import('../../application/ports/out/collector-health.js').CollectorHealthPort}
 */
export function createCollectorHealthAdapter(options) {
  const baseUrl = options.baseUrl.replace(/\/$/, '');
  const timeoutMs = options.timeoutMs ?? 3000;

  return {
    async probe() {
      const checkedAt = options.clock.nowIso();
      const started = Date.now();
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let response;
        try {
          response = await fetch(`${baseUrl}/`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
        if (!response.ok) {
          throw new Error(`Collector health HTTP ${response.status}`);
        }
        // Body is JSON from the contrib health_check extension; parse soft.
        const text = await response.text();
        if (text) {
          try {
            JSON.parse(text);
          } catch {
            // Non-JSON 200 still counts as reachable.
          }
        }
        return {
          available: true,
          latencyMs: Date.now() - started,
          lastError: null,
          checkedAt,
        };
      } catch (error) {
        return {
          available: false,
          latencyMs: Date.now() - started,
          lastError:
            error instanceof Error
              ? error.message || error.name || 'collector probe failed'
              : String(error ?? 'collector probe failed'),
          checkedAt,
        };
      }
    },
  };
}
