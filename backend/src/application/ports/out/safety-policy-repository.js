/**
 * @typedef {object} SafetyPolicyRecord
 * @property {string} id
 * @property {number} version
 * @property {number} recentHumanMinutes
 * @property {string} emergencyPattern
 * @property {number} maxAttempts
 * @property {Record<string, unknown>} rules
 * @property {boolean} active
 * @property {string} createdAt
 *
 * @typedef {object} SafetyPolicyRepository
 * @property {() => Promise<SafetyPolicyRecord|null>} findActive
 * @property {(id: string) => Promise<SafetyPolicyRecord|null>} findById
 */

export {};
