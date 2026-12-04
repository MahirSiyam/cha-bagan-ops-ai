/**
 * Input port: commands that mutate or advance incident investigation state.
 * Driving adapters invoke use cases that satisfy this contract.
 *
 * @typedef {object} IncidentCommandInput
 * @property {string} incidentId
 * @property {string} type
 * @property {string} [actorId]
 * @property {Record<string, unknown>} [payload]
 * @property {string} [correlationId]
 *
 * @typedef {object} IncidentCommandResult
 * @property {string} incidentId
 * @property {string} status
 * @property {string[]} [eventsEmitted]
 *
 * @callback IncidentCommand
 * @param {IncidentCommandInput} input
 * @returns {Promise<IncidentCommandResult>}
 */

export {};
