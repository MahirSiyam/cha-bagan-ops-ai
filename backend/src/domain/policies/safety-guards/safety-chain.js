import { aggregateSafetyDecisions } from '../../value-objects/safety-decision.js';
import { recentHumanChangeGuard } from './recent-human-change.guard.js';
import { emergencyChangeGuard } from './emergency-change.guard.js';
import { gitOpsOwnershipGuard } from './gitops-ownership.guard.js';
import { syncWindowGuard } from './sync-window.guard.js';
import { idempotencyGuard } from './idempotency.guard.js';
import { reversibilityGuard } from './reversibility.guard.js';
import { blastRadiusGuard } from './blast-radius.guard.js';
import { autonomyPolicyGuard } from './autonomy-policy.guard.js';
import { authorizationGuard } from './authorization.guard.js';
import { requiredApprovalGuard } from './required-approval.guard.js';

/**
 * Default Chain of Responsibility — independent composable guards.
 * Aggregation is conservative (REFUSE > HOLD > ALLOW).
 *
 * @type {readonly import('./guard-types.js').SafetyGuard[]}
 */
export const DEFAULT_SAFETY_GUARDS = Object.freeze([
  recentHumanChangeGuard,
  emergencyChangeGuard,
  gitOpsOwnershipGuard,
  syncWindowGuard,
  idempotencyGuard,
  reversibilityGuard,
  blastRadiusGuard,
  autonomyPolicyGuard,
  authorizationGuard,
  requiredApprovalGuard,
]);

/**
 * @param {import('./guard-types.js').SafetyGuard[]} [guards]
 */
export function createSafetyChain(guards = [...DEFAULT_SAFETY_GUARDS]) {
  return {
    /**
     * @param {import('./guard-types.js').SafetyGuardContext} context
     * @returns {import('../../value-objects/safety-decision.js').SafetyDecision}
     */
    evaluate(context) {
      /** @type {import('../../value-objects/safety-decision.js').GuardVerdict[]} */
      const verdicts = [];
      for (const guard of guards) {
        verdicts.push(guard(context));
      }
      return aggregateSafetyDecisions(verdicts);
    },
  };
}
