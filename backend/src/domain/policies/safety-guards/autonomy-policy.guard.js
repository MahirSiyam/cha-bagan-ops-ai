import { createGuardVerdict } from '../../value-objects/safety-decision.js';

/**
 * Extension point: autonomy-level policy (future).
 * @type {import('./guard-types.js').SafetyGuard}
 */
export function autonomyPolicyGuard(context) {
  const level = context.autonomyLevel ?? context.policy?.rules?.autonomyLevel ?? null;
  if (level === 'MANUAL_ONLY') {
    return createGuardVerdict(
      'autonomy_policy',
      'HOLD',
      'Autonomy policy MANUAL_ONLY — all actions require human approval',
      [{ autonomyLevel: level }],
    );
  }
  if (level === 'REFUSE_AUTOMATION') {
    return createGuardVerdict(
      'autonomy_policy',
      'REFUSE',
      'Autonomy policy REFUSE_AUTOMATION — automated remediation disabled',
      [{ autonomyLevel: level }],
    );
  }
  return createGuardVerdict(
    'autonomy_policy',
    'ALLOW',
    'Autonomy policy not restricting (extension point)',
    [{ autonomyLevel: level }],
  );
}
