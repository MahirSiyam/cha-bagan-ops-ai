import { query } from '../sql.js';

/**
 * @param {Record<string, unknown>} row
 */
function mapPolicy(row) {
  return {
    id: String(row.id),
    version: Number(row.version),
    recentHumanMinutes: Number(row.recent_human_minutes),
    emergencyPattern: String(row.emergency_pattern),
    maxAttempts: Number(row.max_attempts),
    rules:
      row.rules && typeof row.rules === 'object'
        ? /** @type {Record<string, unknown>} */ (row.rules)
        : {},
    active: Boolean(row.active),
    createdAt: new Date(/** @type {string|Date} */ (row.created_at)).toISOString(),
  };
}

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/safety-policy-repository.js').SafetyPolicyRepository}
 */
export function createPgSafetyPolicyRepository(executor) {
  return {
    async findActive() {
      const result = await query(
        executor,
        `select * from ops.safety_policies where active = true limit 1`,
      );
      return result.rows[0] ? mapPolicy(result.rows[0]) : null;
    },
    async findById(id) {
      const result = await query(
        executor,
        `select * from ops.safety_policies where id = $1`,
        [id],
      );
      return result.rows[0] ? mapPolicy(result.rows[0]) : null;
    },
  };
}
