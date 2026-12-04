/**
 * @typedef {object} BurnTier
 * @property {number} tier
 * @property {number} longSeconds
 * @property {number} shortSeconds
 * @property {number} threshold
 *
 * @typedef {object} SloConfig
 * @property {string} id
 * @property {string} serviceId
 * @property {number} version
 * @property {number} objective
 * @property {number} windowDays
 * @property {unknown[]} exclusionRules
 * @property {boolean} active
 * @property {string} createdAt
 * @property {string|null} createdBy
 * @property {BurnTier[]} [burnTiers]
 *
 * @typedef {object} SloConfigRepository
 * @property {(id: string) => Promise<SloConfig|null>} findById
 * @property {(filter?: { serviceId?: string, activeOnly?: boolean }) => Promise<SloConfig[]>} list
 * @property {(config: Omit<SloConfig, 'id'|'createdAt'> & { id?: string, createdAt?: string }) => Promise<SloConfig>} save
 */

export {};
