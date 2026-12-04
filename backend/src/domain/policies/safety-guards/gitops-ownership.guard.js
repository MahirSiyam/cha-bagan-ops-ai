import { createGuardVerdict } from '../../value-objects/safety-decision.js';

/**
 * Direct actions that would be reverted by a self-healing GitOps controller → REFUSE.
 * Human approval alone must not bypass controller conflict.
 * @type {import('./guard-types.js').SafetyGuard}
 */
export function gitOpsOwnershipGuard(context) {
  const ladder = String(context.action?.ladder ?? '');
  const mutatesLiveConfig = [
    'REFRESH',
    'ROLL_BACK',
    'QUARANTINE',
    'CIRCUIT_BREAK',
    'FALL_BACK',
  ].includes(ladder);

  if (context.controllerOwned && mutatesLiveConfig) {
    return createGuardVerdict(
      'gitops_ownership',
      'REFUSE',
      `Action ${ladder} would be reverted by self-healing controller` +
        `${context.controllerName ? ` (${context.controllerName})` : ''}; escalate — approval cannot bypass`,
      [
        {
          controllerName: context.controllerName ?? 'unknown',
          ladder,
          bypassByApprovalForbidden: true,
        },
      ],
    );
  }

  return createGuardVerdict(
    'gitops_ownership',
    'ALLOW',
    'No self-healing controller ownership conflict',
    [],
  );
}
