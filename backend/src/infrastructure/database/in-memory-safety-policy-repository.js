import { randomUUID } from 'node:crypto';

/**
 * @param {{ policy?: Partial<import('../../application/ports/out/safety-policy-repository.js').SafetyPolicyRecord> }} [options]
 * @returns {import('../../application/ports/out/safety-policy-repository.js').SafetyPolicyRepository}
 */
export function createInMemorySafetyPolicyRepository(options = {}) {
  const policy = {
    id: options.policy?.id ?? randomUUID(),
    version: options.policy?.version ?? 1,
    recentHumanMinutes: options.policy?.recentHumanMinutes ?? 30,
    emergencyPattern: options.policy?.emergencyPattern ?? '^EMERGENCY-',
    maxAttempts: options.policy?.maxAttempts ?? 2,
    rules: options.policy?.rules ?? {},
    active: options.policy?.active ?? true,
    createdAt: options.policy?.createdAt ?? new Date().toISOString(),
  };

  return {
    async findActive() {
      return policy.active ? policy : null;
    },
    async findById(id) {
      return policy.id === id ? policy : null;
    },
  };
}
