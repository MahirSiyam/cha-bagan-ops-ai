/**
 * Fan-in adapter: Git + audit + deployment change sources.
 * @param {{
 *   sources: import('../../application/ports/out/change-event.js').ChangeEvent[],
 * }} options
 * @returns {import('../../application/ports/out/change-event.js').ChangeEvent}
 */
export function createCompositeChangeAdapter(options) {
  return {
    async listChanges(query) {
      const batches = await Promise.all(
        options.sources.map(async (source) => {
          try {
            return await source.listChanges(query);
          } catch {
            return [];
          }
        }),
      );
      return batches
        .flat()
        .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
    },
  };
}
