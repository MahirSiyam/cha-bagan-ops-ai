import { query } from '../sql.js';
import { mapOperator } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/operator-profile-repository.js').OperatorProfileRepository}
 */
export function createPgOperatorProfileRepository(executor) {
  return {
    async findByUserId(userId) {
      const result = await query(
        executor,
        `select user_id, display_name, role, team_id, active, created_at
         from ops.operator_profiles where user_id = $1`,
        [userId],
      );
      return result.rows[0] ? mapOperator(result.rows[0]) : null;
    },

    async save(profile) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.operator_profiles (user_id, display_name, role, team_id, active)
           values ($1,$2,$3,$4,$5)
           on conflict (user_id) do update set
             display_name = excluded.display_name,
             role = excluded.role,
             team_id = excluded.team_id,
             active = excluded.active
           returning user_id, display_name, role, team_id, active, created_at`,
          [
            profile.userId,
            profile.displayName,
            profile.role,
            profile.teamId,
            profile.active,
          ],
        );
        return mapOperator(result.rows[0]);
      });
    },
  };
}
