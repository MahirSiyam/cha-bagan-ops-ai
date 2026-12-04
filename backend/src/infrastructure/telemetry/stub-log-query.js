/**
 * @returns {import('../../application/ports/out/log-query.js').LogQuery}
 */
export function createStubLogQuery() {
  return {
    async query() {
      return { entries: [] };
    },
  };
}
