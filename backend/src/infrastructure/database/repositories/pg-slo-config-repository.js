import { query } from '../sql.js';
import { mapBurnTier, mapSloConfig } from '../mappers.js';
import { withPgErrorMapping } from '../pg-errors.js';

/**
 * @param {import('../sql.js').PgExecutor} executor
 * @returns {import('../../../application/ports/out/slo-config-repository.js').SloConfigRepository}
 */
export function createPgSloConfigRepository(executor) {
  return {
    async findById(id) {
      const result = await query(
        executor,
        `select id, service_id, version, objective, window_days, exclusion_rules,
                active, created_at, created_by
         from ops.slo_configs where id = $1`,
        [id],
      );
      if (!result.rows[0]) {
        return null;
      }
      const config = mapSloConfig(result.rows[0]);
      const tiers = await query(
        executor,
        `select tier, long_seconds, short_seconds, threshold
         from ops.burn_tiers where slo_config_id = $1 order by tier`,
        [id],
      );
      return { ...config, burnTiers: tiers.rows.map(mapBurnTier) };
    },

    async list(filter = {}) {
      /** @type {unknown[]} */
      const params = [];
      const clauses = [];
      if (filter.serviceId) {
        params.push(filter.serviceId);
        clauses.push(`service_id = $${params.length}`);
      }
      if (filter.activeOnly !== false) {
        clauses.push('active = true');
      }
      const where = clauses.length ? `where ${clauses.join(' and ')}` : '';
      const result = await query(
        executor,
        `select id, service_id, version, objective, window_days, exclusion_rules,
                active, created_at, created_by
         from ops.slo_configs ${where}
         order by service_id, version desc`,
        params,
      );
      const configs = result.rows.map(mapSloConfig);
      if (configs.length === 0) {
        return configs;
      }
      const ids = configs.map((c) => c.id);
      const tiers = await query(
        executor,
        `select slo_config_id, tier, long_seconds, short_seconds, threshold
         from ops.burn_tiers where slo_config_id = any($1::uuid[])
         order by slo_config_id, tier`,
        [ids],
      );
      /** @type {Map<string, ReturnType<typeof mapBurnTier>[]>} */
      const byConfig = new Map();
      for (const row of tiers.rows) {
        const key = String(row.slo_config_id);
        const list = byConfig.get(key) ?? [];
        list.push(mapBurnTier(row));
        byConfig.set(key, list);
      }
      return configs.map((config) => ({
        ...config,
        burnTiers: byConfig.get(config.id) ?? [],
      }));
    },

    async save(config) {
      return withPgErrorMapping(async () => {
        if (config.active) {
          await query(
            executor,
            `update ops.slo_configs set active = false
             where service_id = $1 and active = true`,
            [config.serviceId],
          );
        }
        const result = await query(
          executor,
          `insert into ops.slo_configs
             (id, service_id, version, objective, window_days, exclusion_rules, active, created_by)
           values (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6::jsonb, $7, $8)
           on conflict (service_id, version) do update set
             objective = excluded.objective,
             window_days = excluded.window_days,
             exclusion_rules = excluded.exclusion_rules,
             active = excluded.active,
             created_by = excluded.created_by
           returning id, service_id, version, objective, window_days, exclusion_rules,
                     active, created_at, created_by`,
          [
            config.id ?? null,
            config.serviceId,
            config.version,
            config.objective,
            config.windowDays,
            JSON.stringify(config.exclusionRules ?? []),
            config.active,
            config.createdBy,
          ],
        );
        return mapSloConfig(result.rows[0]);
      });
    },
  };
}
