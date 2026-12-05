/**
 * Build operator-facing links to Prometheus / Loki / Tempo / Grafana UIs.
 * Returns null when a real interface URL is not configured — never invents.
 *
 * @param {{
 *   prometheusUrl?: string,
 *   lokiUrl?: string,
 *   tempoUrl?: string,
 *   grafanaUrl?: string,
 * }} options
 */
export function createQueryUiLinkBuilder(options = {}) {
  /**
   * @param {{
   *   signalType: string,
   *   expression: string,
   *   windowStart: string,
   *   windowEnd: string,
   *   dataSource: string,
   * }} q
   * @returns {string|null}
   */
  return function buildQueryUiLink(q) {
    const startMs = Date.parse(q.windowStart);
    const endMs = Date.parse(q.windowEnd);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) return null;

    if (options.grafanaUrl) {
      const base = options.grafanaUrl.replace(/\/$/, '');
      if (q.signalType === 'METRIC') {
        return `${base}/explore?left=${encodeURIComponent(
          JSON.stringify({
            datasource: 'Prometheus',
            queries: [{ expr: q.expression }],
            range: { from: q.windowStart, to: q.windowEnd },
          }),
        )}`;
      }
      if (q.signalType === 'LOG') {
        return `${base}/explore?left=${encodeURIComponent(
          JSON.stringify({
            datasource: 'Loki',
            queries: [{ expr: q.expression }],
            range: { from: q.windowStart, to: q.windowEnd },
          }),
        )}`;
      }
      if (q.signalType === 'TRACE' && q.expression.startsWith('traceId=')) {
        const traceId = q.expression.slice('traceId='.length);
        return `${base}/explore?left=${encodeURIComponent(
          JSON.stringify({
            datasource: 'Tempo',
            queries: [{ query: traceId, queryType: 'traceql' }],
          }),
        )}`;
      }
    }

    if (q.signalType === 'METRIC' && options.prometheusUrl) {
      const base = options.prometheusUrl.replace(/\/$/, '');
      return (
        `${base}/graph?g0.expr=${encodeURIComponent(q.expression)}` +
        `&g0.range_input=${Math.max(60, Math.round((endMs - startMs) / 1000))}s`
      );
    }

    if (q.signalType === 'LOG' && options.lokiUrl) {
      // Loki has no universal UI; avoid fake links unless Grafana is configured.
      return null;
    }

    if (q.signalType === 'TRACE' && options.tempoUrl && q.expression.startsWith('traceId=')) {
      const base = options.tempoUrl.replace(/\/$/, '');
      const traceId = q.expression.slice('traceId='.length);
      return `${base}/api/traces/${encodeURIComponent(traceId)}`;
    }

    return null;
  };
}
