/**
 * Output port: read-only lookup of managed configuration objects
 * (DestinationRule, Deployment, …) so remediation actions can be bound to a
 * concrete target object rather than a bare service id.
 *
 * @typedef {object} ConfigObjectRecord
 * @property {string} id
 * @property {string} kind
 * @property {string} name
 * @property {string|null} serviceId
 *
 * @typedef {object} ConfigObjectRepository
 * @property {(serviceId: string) => Promise<ConfigObjectRecord[]>} listByService
 */

export {};
