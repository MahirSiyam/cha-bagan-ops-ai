/**
 * @returns {import('../../application/ports/out/metrics-query.js').MetricsQuery}
 */
export function createStubMetricsQuery() {
  return {
    async query() {
      return { metricName: 'unavailable', samples: [] };
    },
  };
}
