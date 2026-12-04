import { assertPermission } from './authorize-permission.js';
import {
  DEFAULT_BURN_TIERS,
  DEFAULT_BUDGET_WINDOW_DAYS,
  DEFAULT_EXCLUSION_RULES,
  DEFAULT_OBJECTIVE,
  isEdgeService,
} from '../../domain/value-objects/service-topology.js';
import { DomainError } from '../../domain/errors/domain-error.js';
import { DependencyUnavailableError } from '../../domain/errors/http-domain-error.js';
import { createExclusionStrategy } from '../../domain/policies/exclusion-strategies.js';

/**
 * Versioned SLO configuration update without telemetry re-ingestion.
 *
 * @param {{
 *   sloConfigs: import('../ports/out/slo-config-repository.js').SloConfigRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createUpdateSloConfiguration(deps) {
  /**
   * @param {{
   *   operatorRole: import('../../domain/value-objects/operator-role.js').OperatorRole,
   *   operatorId?: string|null,
   *   serviceId: string,
   *   objective?: number,
   *   windowDays?: number,
   *   exclusionRules?: string[],
   *   burnTiers?: import('../../domain/value-objects/service-topology.js').DEFAULT_BURN_TIERS[number][],
   * }} input
   */
  return async function updateSloConfiguration(input) {
    assertPermission(input.operatorRole, 'UPDATE_SLO_CONFIGURATION');

    if (!deps.sloConfigs) {
      throw new DependencyUnavailableError('SLO configuration store unavailable');
    }
    if (!isEdgeService(input.serviceId)) {
      throw new DomainError(
        'User-visible SLO configuration applies only to edge-path services',
        { code: 'OFF_EDGE_SLO_CONFIG' },
      );
    }

    const objective = input.objective ?? DEFAULT_OBJECTIVE;
    const windowDays = input.windowDays ?? DEFAULT_BUDGET_WINDOW_DAYS;
    const exclusionRules = input.exclusionRules ?? [...DEFAULT_EXCLUSION_RULES];
    const burnTiers = input.burnTiers ?? [...DEFAULT_BURN_TIERS];

    if (!(objective > 0 && objective < 1)) {
      throw new DomainError('objective must be in (0,1)', {
        code: 'INVALID_SLO_CONFIG',
      });
    }
    // Validate exclusion rule ids via strategy factory (throws on unknown).
    createExclusionStrategy(exclusionRules);

    const existing = await deps.sloConfigs.list({
      serviceId: input.serviceId,
      activeOnly: false,
    });
    const priorActive = existing.find((item) => item.active) ?? null;
    const nextVersion =
      existing.reduce((max, item) => Math.max(max, item.version), 0) + 1;

    const saved = await deps.sloConfigs.save({
      serviceId: input.serviceId,
      version: nextVersion,
      objective,
      windowDays,
      exclusionRules,
      active: true,
      createdBy: input.operatorId ?? null,
      burnTiers: burnTiers.map((t) => ({ ...t })),
    });

    const previousActive = priorActive
      ? { ...priorActive, active: false }
      : null;

    if (deps.audit) {
      await deps.audit.append({
        incidentId: null,
        eventType: 'slo_config.updated',
        actorId: input.operatorId ?? null,
        actorLabel: input.operatorRole,
        entityType: 'slo_config',
        entityId: saved.id,
        note: `SLO config v${nextVersion} for ${input.serviceId}`,
        beforeState: priorActive,
        afterState: saved,
      });
    }

    return {
      config: saved,
      previousActive,
      updatedAt: deps.clock.nowIso(),
    };
  };
}
