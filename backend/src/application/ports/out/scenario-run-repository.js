/**
 * @typedef {object} ScenarioRun
 * @property {string} id
 * @property {string|null} scenarioCode
 * @property {'FIXTURE'|'LIVE'} source
 * @property {string|null} fixtureVersion
 * @property {string|null} fixtureDigest
 * @property {string|null} simulatedNow
 * @property {string} startedAt
 * @property {string|null} endedAt
 * @property {'RUNNING'|'COMPLETED'|'FAILED'} status
 * @property {Record<string, unknown>} assumptions
 *
 * @typedef {object} ScenarioRunRepository
 * @property {(run: Omit<ScenarioRun, 'id'|'startedAt'> & { id?: string, startedAt?: string }) => Promise<ScenarioRun>} create
 * @property {(id: string) => Promise<ScenarioRun|null>} findById
 * @property {() => Promise<ScenarioRun|null>} [findLatestLive] newest RUNNING LIVE run (poll worker recovery after restart)
 * @property {(id: string, patch: Partial<Pick<ScenarioRun, 'status'|'endedAt'|'assumptions'>>) => Promise<ScenarioRun>} update
 */

export {};
