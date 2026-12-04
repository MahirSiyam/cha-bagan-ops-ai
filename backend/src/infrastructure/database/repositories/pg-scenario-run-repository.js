import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {Record<string, unknown>} row
 */
function mapRun(row) {
  return {
    id: String(row.id),
    scenarioCode: row.scenario_code == null ? null : String(row.scenario_code),
    source: /** @type {'FIXTURE'|'LIVE'} */ (row.source),
    fixtureVersion: row.fixture_version == null ? null : String(row.fixture_version),
    fixtureDigest: row.fixture_digest == null ? null : String(row.fixture_digest),
    simulatedNow: row.simulated_now
      ? new Date(/** @type {string|Date} */ (row.simulated_now)).toISOString()
      : null,
    startedAt: new Date(/** @type {string|Date} */ (row.started_at)).toISOString(),
    endedAt: row.ended_at
      ? new Date(/** @type {string|Date} */ (row.ended_at)).toISOString()
      : null,
    status: /** @type {'RUNNING'|'COMPLETED'|'FAILED'} */ (row.status),
    assumptions: /** @type {Record<string, unknown>} */ (row.assumptions ?? {}),
  };
}

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/scenario-run-repository.js').ScenarioRunRepository}
 */
export function createPgScenarioRunRepository(executor) {
  return {
    async create(run) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.scenario_runs (
             id, scenario_code, source, fixture_version, fixture_digest,
             simulated_now, status, assumptions
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8::jsonb
           )
           returning *`,
          [
            run.id ?? null,
            run.scenarioCode,
            run.source,
            run.fixtureVersion,
            run.fixtureDigest,
            run.simulatedNow,
            run.status,
            JSON.stringify(run.assumptions ?? {}),
          ],
        );
        return mapRun(result.rows[0]);
      });
    },

    async findLatestLive() {
      const result = await query(
        executor,
        `select * from ops.scenario_runs
          where source = 'LIVE' and status = 'RUNNING'
          order by started_at desc limit 1`,
      );
      return result.rows[0] ? mapRun(result.rows[0]) : null;
    },

    async findById(id) {
      const result = await query(
        executor,
        `select * from ops.scenario_runs where id = $1`,
        [id],
      );
      return result.rows[0] ? mapRun(result.rows[0]) : null;
    },

    async update(id, patch) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `update ops.scenario_runs set
             status = coalesce($2, status),
             ended_at = coalesce($3::timestamptz, ended_at),
             assumptions = coalesce($4::jsonb, assumptions)
           where id = $1
           returning *`,
          [
            id,
            patch.status ?? null,
            patch.endedAt ?? null,
            patch.assumptions == null ? null : JSON.stringify(patch.assumptions),
          ],
        );
        return mapRun(result.rows[0]);
      });
    },
  };
}
