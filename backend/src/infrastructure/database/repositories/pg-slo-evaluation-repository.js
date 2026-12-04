import { query } from '../sql.js';
import { withPgErrorMapping } from '../pg-errors.js';

const SLI_UPSERT = `on conflict (run_id, slo_config_id, source, bucket_key) where bucket_key is not null
           do update set
             window_start = excluded.window_start, window_end = excluded.window_end,
             coverage = excluded.coverage, observed_count = excluded.observed_count,
             eligible_count = excluded.eligible_count, success_count = excluded.success_count,
             failure_count = excluded.failure_count, raw_error_rate = excluded.raw_error_rate,
             sli = excluded.sli, burn_rate = excluded.burn_rate, exclusions = excluded.exclusions,
             counterfactuals = excluded.counterfactuals, assumptions = excluded.assumptions,
             evaluated_at = now()`;

const BURN_UPSERT = `on conflict (run_id, slo_config_id, tier, bucket_key) where bucket_key is not null
           do update set
             evaluated_at = excluded.evaluated_at,
             long_evaluation_id = excluded.long_evaluation_id,
             short_evaluation_id = excluded.short_evaluation_id,
             decision = excluded.decision, reason = excluded.reason`;

const BUDGET_UPSERT = `on conflict (run_id, slo_config_id, bucket_key) where bucket_key is not null
           do update set
             window_start = excluded.window_start, window_end = excluded.window_end,
             basis = excluded.basis, eligible_requests = excluded.eligible_requests,
             allowed_failures = excluded.allowed_failures, consumed_failures = excluded.consumed_failures,
             assumptions = excluded.assumptions`;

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
             raw_error_rate, sli, burn_rate, exclusions, counterfactuals, assumptions, bucket_key
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7,
             $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16::jsonb, $17::jsonb, $18
           )
           ${record.bucketKey ? SLI_UPSERT : ''}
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
            record.bucketKey ?? null,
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
             long_evaluation_id, short_evaluation_id, decision, reason, bucket_key
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10
           )
           ${record.bucketKey ? BURN_UPSERT : ''}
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
            record.bucketKey ?? null,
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
             eligible_requests, allowed_failures, consumed_failures, assumptions, bucket_key
           ) values (
             coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6,
             $7, $8, $9, $10::jsonb, $11
           )
           ${record.bucketKey ? BUDGET_UPSERT : ''}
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
            record.bucketKey ?? null,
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

    async listSliPage(runId, page = {}) {
      const limit = Math.min(Math.max(page.limit ?? 50, 1), 500);
      /** @type {unknown[]} */
      const params = [runId];
      let where = 'where s.run_id = $1';
      if (page.before) {
        params.push(page.before);
        where += ` and s.window_end < $${params.length}`;
      }
      if (page.serviceId) {
        params.push(page.serviceId);
        where += ` and c.service_id = $${params.length}`;
      }
      params.push(limit + 1);
      const result = await query(
        executor,
        `select s.* from ops.sli_evaluations s
           join ops.slo_configs c on c.id = s.slo_config_id
           ${where}
          order by s.window_end desc, s.id desc
          limit $${params.length}`,
        params,
      );
      const items = result.rows.slice(0, limit).map((row) => ({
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
        bucketKey: row.bucket_key ?? null,
      }));
      return {
        items,
        nextCursor: result.rows.length > limit ? items[items.length - 1].windowEnd : null,
      };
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
        bucketKey: row.bucket_key ?? null,
      }));
    },
  };
}
