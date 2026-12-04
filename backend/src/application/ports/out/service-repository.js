/**
 * @typedef {object} ServiceRecord
 * @property {string} id
 * @property {string} name
 * @property {string} teamId
 * @property {boolean} onEdgePath
 * @property {string|null} description
 * @property {boolean} active
 *
 * @typedef {object} ServiceDependency
 * @property {string} callerId
 * @property {string} calleeId
 * @property {boolean} onEdgePath
 *
 * @typedef {object} ServiceRepository
 * @property {(id: string) => Promise<ServiceRecord|null>} findById
 * @property {(filter?: { activeOnly?: boolean }) => Promise<ServiceRecord[]>} list
 * @property {(service: ServiceRecord) => Promise<ServiceRecord>} save
 * @property {() => Promise<ServiceDependency[]>} listDependencies
 */

export {};
