import { createGuardVerdict } from '../../value-objects/safety-decision.js';

/**
 * Reversibility assessment guard.
 * @type {import('./guard-types.js').SafetyGuard}
 */
export function reversibilityGuard(context) {
  const reversible = context.action?.reversible;
  const compensation = context.action?.compensation;

  if (reversible === false && !compensation) {
    return createGuardVerdict(
      'reversibility',
      'REFUSE',
      'Irreversible action without compensation strategy is refused',
      [{ reversible, compensation: null }],
    );
  }
  if (reversible === false) {
    return createGuardVerdict(
      'reversibility',
      'HOLD',
      'Irreversible action with compensation requires human approval',
      [{ reversible, compensation }],
    );
  }
  if (!compensation) {
    return createGuardVerdict(
      'reversibility',
      'HOLD',
      'Missing compensation strategy — require human review',
      [{ reversible: true, compensation: null }],
    );
  }
  return createGuardVerdict(
    'reversibility',
    'ALLOW',
    'Action is reversible with compensation strategy',
    [{ reversible: true, compensation }],
  );
}
