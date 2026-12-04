import { randomUUID } from 'node:crypto';

/**
 * @returns {import('../../application/ports/out/remediation-repository.js').RemediationRepository}
 */
export function createInMemoryRemediationRepository() {
  /** @type {Map<string, import('../../application/ports/out/remediation-repository.js').RemediationPlan>} */
  const plans = new Map();
  /** @type {Map<string, import('../../application/ports/out/remediation-repository.js').RemediationActionRecord>} */
  const actions = new Map();

  return {
    async findPlanById(id) {
      return plans.get(id) ?? null;
    },
    async listPlansByIncident(incidentId) {
      return [...plans.values()]
        .filter((p) => p.incidentId === incidentId)
        .sort((a, b) => a.version - b.version);
    },
    async savePlan(plan) {
      const id = plan.id ?? randomUUID();
      const saved = {
        ...plan,
        id,
        createdAt: plan.createdAt ?? new Date().toISOString(),
      };
      plans.set(id, saved);
      return saved;
    },
    async appendAction(action) {
      const id = action.id ?? randomUUID();
      const saved = {
        ...action,
        id,
        createdAt: action.createdAt ?? new Date().toISOString(),
      };
      actions.set(id, saved);
      return saved;
    },
    async listActionsByPlan(planId) {
      return [...actions.values()]
        .filter((a) => a.planId === planId)
        .sort((a, b) => a.position - b.position);
    },
    async findActionById(actionId) {
      return actions.get(actionId) ?? null;
    },
  };
}
