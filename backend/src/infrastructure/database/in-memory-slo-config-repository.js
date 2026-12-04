/**
 * @returns {import('../../application/ports/out/slo-config-repository.js').SloConfigRepository}
 */
export function createInMemorySloConfigRepository() {
  /** @type {Map<string, import('../../application/ports/out/slo-config-repository.js').SloConfig>} */
  const store = new Map();
  let seq = 0;

  return {
    async findById(id) {
      return store.get(id) ?? null;
    },
    async list(filter = {}) {
      return [...store.values()].filter((item) => {
        if (filter.serviceId && item.serviceId !== filter.serviceId) return false;
        if (filter.activeOnly !== false && !item.active) return false;
        return true;
      });
    },
    async save(config) {
      const id = config.id ?? `slo-${++seq}`;
      if (config.active) {
        for (const [key, existing] of store.entries()) {
          if (existing.serviceId === config.serviceId && existing.active) {
            store.set(key, { ...existing, active: false });
          }
        }
      }
      const saved = {
        ...config,
        id,
        createdAt: config.createdAt ?? new Date().toISOString(),
      };
      store.set(id, saved);
      return saved;
    },
  };
}
