/**
 * In-memory UnitOfWork. Supports optional rollback snapshot for tests.
 *
 * @param {import('../../application/ports/out/unit-of-work.js').UnitOfWorkContext & Record<string, any>} context
 * @param {{ enableRollback?: boolean }} [options]
 * @returns {import('../../application/ports/out/unit-of-work.js').UnitOfWork}
 */
export function createInMemoryUnitOfWork(context, options = {}) {
  return {
    async run(work) {
      if (!options.enableRollback) {
        return work(context);
      }

      // Shallow snapshot of Map-backed stores when present (best-effort test helper).
      const snapshots = snapshotMaps(context);
      try {
        return await work(context);
      } catch (error) {
        restoreMaps(snapshots);
        throw error;
      }
    },
  };
}

/**
 * @param {Record<string, any>} context
 */
function snapshotMaps(context) {
  /** @type {Array<{ target: Map<any, any>, entries: Array<[any, any]> }>} */
  const snaps = [];
  for (const value of Object.values(context)) {
    if (value && typeof value === 'object' && value.__store instanceof Map) {
      snaps.push({
        target: value.__store,
        entries: [...value.__store.entries()].map(([k, v]) => [
          k,
          structuredCloneSafe(v),
        ]),
      });
    }
  }
  return snaps;
}

/**
 * @param {Array<{ target: Map<any, any>, entries: Array<[any, any]> }>} snaps
 */
function restoreMaps(snaps) {
  for (const snap of snaps) {
    snap.target.clear();
    for (const [k, v] of snap.entries) {
      snap.target.set(k, v);
    }
  }
}

/**
 * @param {unknown} value
 */
function structuredCloneSafe(value) {
  return JSON.parse(JSON.stringify(value));
}
