import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/slo-evaluation-repository.js').SloEvaluationRepository}
 */
export function createPgSloEvaluationRepository(executor) {
  return {
    async saveSliEvaluation(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.sli_evaluations (
             id, run_id, slo_config_id, window_start, window_end, source, coverage,
             observed_count, eligible_count, success_count, failure_count,
             raw_error_rate, sli, burn_rate, exclusions, counterfactuals, assumptions
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7,
             $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16::jsonb, $17::jsonb
           )
           returning id, run_id, slo_config_id, window_start, window_end, source, coverage,
                     observed_count, eligible_count, success_count, failure_count,
                     raw_error_rate, sli, burn_rate, exclusions, counterfactuals, assumptions`,
          [
            record.id ?? null,
            record.runId,
            record.sloConfigId,
            record.windowStart,
            record.windowEnd,
            record.source,
            record.coverage,
            record.observedCount,
            record.eligibleCount,
            record.successCount,
            record.failureCount,
            record.rawErrorRate,
            record.sli,
            record.burnRate,
            JSON.stringify(record.exclusions ?? {}),
            JSON.stringify(record.counterfactuals ?? {}),
            JSON.stringify(record.assumptions ?? {}),
          ],
        );
        const row = result.rows[0];
        return {
          id: String(row.id),
          runId: String(row.run_id),
          sloConfigId: String(row.slo_config_id),
          windowStart: new Date(row.window_start).toISOString(),
          windowEnd: new Date(row.window_end).toISOString(),
          source: row.source,
          coverage: row.coverage,
          observedCount: Number(row.observed_count),
          eligibleCount: Number(row.eligible_count),
          successCount: Number(row.success_count),
          failureCount: Number(row.failure_count),
          rawErrorRate: row.raw_error_rate == null ? null : Number(row.raw_error_rate),
          sli: row.sli == null ? null : Number(row.sli),
          burnRate: row.burn_rate == null ? null : Number(row.burn_rate),
          exclusions: row.exclusions ?? {},
          counterfactuals: row.counterfactuals ?? {},
          assumptions: row.assumptions ?? {},
        };
      });
    },

    async saveBurnEvaluation(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.burn_evaluations (
             id, run_id, slo_config_id, tier, evaluated_at,
             long_evaluation_id, short_evaluation_id, decision, reason
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9
           )
           returning *`,
          [
            record.id ?? null,
            record.runId,
            record.sloConfigId,
            record.tier,
            record.evaluatedAt,
            record.longEvaluationId,
            record.shortEvaluationId,
            record.decision,
            record.reason,
          ],
        );
        const row = result.rows[0];
        return {
          id: String(row.id),
          runId: String(row.run_id),
          sloConfigId: String(row.slo_config_id),
          tier: Number(row.tier),
          evaluatedAt: new Date(row.evaluated_at).toISOString(),
          longEvaluationId: row.long_evaluation_id == null ? null : String(row.long_evaluation_id),
          shortEvaluationId:
            row.short_evaluation_id == null ? null : String(row.short_evaluation_id),
          decision: row.decision,
          reason: String(row.reason),
        };
      });
    },

    async saveErrorBudgetSnapshot(record) {
      return withPgErrorMapping(async () => {
        const result = await query(
          executor,
          `insert into ops.error_budget_snapshots (
             id, run_id, slo_config_id, window_start, window_end, basis,
             eligible_requests, allowed_failures, consumed_failures, assumptions
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6,
             $7, $8, $9, $10::jsonb
           )
           returning *`,
          [
            record.id ?? null,
            record.runId,
            record.sloConfigId,
            record.windowStart,
            record.windowEnd,
            record.basis,
            record.eligibleRequests,
            record.allowedFailures,
            record.consumedFailures,
            JSON.stringify(record.assumptions ?? {}),
          ],
        );
        const row = result.rows[0];
        return {
          id: String(row.id),
          runId: String(row.run_id),
          sloConfigId: String(row.slo_config_id),
          windowStart: new Date(row.window_start).toISOString(),
          windowEnd: new Date(row.window_end).toISOString(),
          basis: row.basis,
          eligibleRequests:
            row.eligible_requests == null ? null : Number(row.eligible_requests),
          allowedFailures:
            row.allowed_failures == null ? null : Number(row.allowed_failures),
          consumedFailures:
            row.consumed_failures == null ? null : Number(row.consumed_failures),
          assumptions: row.assumptions ?? {},
        };
      });
    },

    async listSliByRun(runId) {
      const result = await query(
        executor,
        `select * from ops.sli_evaluations where run_id = $1 order by evaluated_at`,
        [runId],
      );
      return result.rows.map((row) => ({
        id: String(row.id),
        runId: String(row.run_id),
        sloConfigId: String(row.slo_config_id),
        windowStart: new Date(row.window_start).toISOString(),
        windowEnd: new Date(row.window_end).toISOString(),
        source: row.source,
        coverage: row.coverage,
        observedCount: Number(row.observed_count),
        eligibleCount: Number(row.eligible_count),
        successCount: Number(row.success_count),
        failureCount: Number(row.failure_count),
        rawErrorRate: row.raw_error_rate == null ? null : Number(row.raw_error_rate),
        sli: row.sli == null ? null : Number(row.sli),
        burnRate: row.burn_rate == null ? null : Number(row.burn_rate),
        exclusions: row.exclusions ?? {},
        counterfactuals: row.counterfactuals ?? {},
        assumptions: row.assumptions ?? {},
      }));
    },
  };
}
