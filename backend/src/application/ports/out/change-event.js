/**
 * Output port: fetch deployment / config / code change events.
 *
 * @typedef {object} ChangeEventQuery
 * @property {string} service
 * @property {string} from
 * @property {string} to
 * @property {string} [incidentId]
 *
 * @typedef {object} ChangeEventRecord
 * @property {string} id
 * @property {string} service
 * @property {string} type
 * @property {string} timestamp
 * @property {string} [summary]
 * @property {Record<string, unknown>} [metadata]
 *
 * @typedef {object} ChangeEvent
 * @property {(query: ChangeEventQuery) => Promise<ChangeEventRecord[]>} listChanges
 */

export {};
