/**
 * @returns {import('../../application/ports/out/trace-query.js').TraceQuery}
 */
export function createStubTraceQuery() {
  return {
    async query() {
      return { spans: [] };
    },
  };
}
