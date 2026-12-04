import { createGuardVerdict } from '../../value-objects/safety-decision.js';
import { roleHasPermission } from '../role-permissions.js';

/**
 * Authorization guard — operator must hold APPROVE_PLAN / EXECUTE as applicable.
 * For safety evaluation without an operator (AI propose path), HOLD if approval required.
 * @type {import('./guard-types.js').SafetyGuard}
 */
export function authorizationGuard(context) {
  const requiresApproval = Boolean(
    context.action?.requiresApproval ||
      ['ROLL_BACK', 'QUARANTINE', 'CIRCUIT_BREAK', 'FALL_BACK'].includes(
        String(context.action?.ladder ?? ''),
      ),
  );

  if (context.operatorAuthorized === true) {
    return createGuardVerdict(
      'authorization',
      'ALLOW',
      'Operator authorized for remediation approval path',
      [{ role: context.operatorRole ?? null }],
    );
  }

  if (context.operatorRole) {
    const canApprove = roleHasPermission(context.operatorRole, 'APPROVE_PLAN');
    if (!canApprove && requiresApproval) {
      return createGuardVerdict(
        'authorization',
        'REFUSE',
        `Role ${context.operatorRole} is not authorized to approve remediation`,
        [{ role: context.operatorRole, permission: 'APPROVE_PLAN' }],
      );
    }
    if (canApprove) {
      return createGuardVerdict(
        'authorization',
        requiresApproval ? 'HOLD' : 'ALLOW',
        canApprove
          ? 'Operator role may approve; action still subject to approval workflow'
          : 'Authorized',
        [{ role: context.operatorRole }],
      );
    }
  }

  if (requiresApproval) {
    return createGuardVerdict(
      'authorization',
      'HOLD',
      'Action requires authorized human approval',
      [],
    );
  }

  return createGuardVerdict(
    'authorization',
    'ALLOW',
    'No elevated authorization required for this ladder level',
    [],
  );
}
