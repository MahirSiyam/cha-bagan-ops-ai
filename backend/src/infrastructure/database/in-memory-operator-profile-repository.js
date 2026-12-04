/**
 * @returns {import('../../application/ports/out/operator-profile-repository.js').OperatorProfileRepository}
 */
export function createInMemoryOperatorProfileRepository() {
  /** @type {Map<string, import('../../application/ports/out/operator-profile-repository.js').OperatorProfile>} */
  const store = new Map();

  return {
    async findByUserId(userId) {
      return store.get(userId) ?? null;
    },
    async save(profile) {
      const saved = {
        ...profile,
        createdAt: profile.createdAt ?? new Date().toISOString(),
      };
      store.set(saved.userId, saved);
      return saved;
    },
  };
}
