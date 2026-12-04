/**
 * @typedef {import('../../../domain/value-objects/operator-role.js').OperatorRole} OperatorRole
 *
 * @typedef {object} OperatorProfile
 * @property {string} userId
 * @property {string} displayName
 * @property {OperatorRole} role
 * @property {string|null} teamId
 * @property {boolean} active
 * @property {string} createdAt
 *
 * @typedef {object} OperatorProfileRepository
 * @property {(userId: string) => Promise<OperatorProfile|null>} findByUserId
 * @property {(profile: Omit<OperatorProfile, 'createdAt'> & { createdAt?: string }) => Promise<OperatorProfile>} save
 */

export {};
