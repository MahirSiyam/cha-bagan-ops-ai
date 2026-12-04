import { query } from '../sql.js';
import { mapRemediationAction, mapRemediationPlan } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/remediation-repository.js').RemediationRepository}
 */
export function createPgRemediationRepository(executor) {
  return {
    async findPlanById(id) {
      const result = await query(
        executor,
        `select * from ops.remediation_plans where id = $1`,
        [id],
      );
      return result.rows[0] ? mapRemediationPlan(result.rows[0]) : null;
    },

    async listPlansByIncident(incidentId) {
      const result = await query(
        executor,
        `select * from ops.remediation_plans where incident_id = $1 order by version`,
        [incidentId],
      );
      return result.rows.map(mapRemediationPlan);
    },

    async savePlan(plan) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.remediation_plans (id, incident_id, version, status, summary)
           values (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5)
           on conflict (incident_id, version) do update set
             status = excluded.status,
             summary = excluded.summary
           returning *`,
          [
            plan.id ?? null,
            plan.incidentId,
            plan.version,
            plan.status,
            plan.summary,
          ],
        );
        return mapRemediationPlan(result.rows[0]);
      });
    },

    async appendAction(action) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.remediation_actions (
             id, incident_id, plan_id, position, ladder, target_object_id, target,
             arguments, action_digest, idempotency, reversible, blast_radius,
             preconditions, compensation, expected_outcome
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5::ops.ladder_level, $6, $7,
             $8::jsonb, $9, $10::ops.idempotency_class, $11, $12::jsonb,
             $13::jsonb, $14::jsonb, $15
           )
           returning *`,
          [
            action.id ?? null,
            action.incidentId,
            action.planId,
            action.position,
            action.ladder,
            action.targetObjectId,
            action.target,
            JSON.stringify(action.arguments ?? {}),
            action.actionDigest,
            action.idempotency,
            action.reversible,
            JSON.stringify(action.blastRadius ?? {}),
            JSON.stringify(action.preconditions ?? {}),
            action.compensation == null ? null : JSON.stringify(action.compensation),
            action.expectedOutcome,
          ],
        );
        return mapRemediationAction(result.rows[0]);
      });
    },

    async listActionsByPlan(planId) {
      const result = await query(
        executor,
        `select * from ops.remediation_actions where plan_id = $1 order by position`,
        [planId],
      );
      return result.rows.map(mapRemediationAction);
    },

    async findActionById(actionId) {
      const result = await query(
        executor,
        `select * from ops.remediation_actions where id = $1`,
        [actionId],
      );
      return result.rows[0] ? mapRemediationAction(result.rows[0]) : null;
    },
  };
}
