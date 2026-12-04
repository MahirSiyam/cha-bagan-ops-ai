import { createGuardVerdict } from '../../value-objects/safety-decision.js';

/**
 * Required-approval guard — expired or mismatched digests do not permit execution.
 * @type {import('./guard-types.js').SafetyGuard}
 */
export function requiredApprovalGuard(context) {
  const requiresApproval = Boolean(context.action?.requiresApproval);

  if (!requiresApproval) {
    return createGuardVerdict(
      'required_approval',
      'ALLOW',
      'Action does not require prior approval',
      [],
    );
  }

  if (context.approvalPresent && context.approvalExpired) {
    return createGuardVerdict(
      'required_approval',
      'REFUSE',
      'Approval has expired and must not permit execution',
      [{ approvalExpired: true }],
    );
  }

  if (context.approvalPresent && context.approvalDigestMatches === false) {
    return createGuardVerdict(
      'required_approval',
      'REFUSE',
      'Approval digest does not match current action — edit invalidated prior approval',
      [{ digestMatch: false }],
    );
  }

  if (context.approvalPresent && context.approvalDigestMatches) {
    return createGuardVerdict(
      'required_approval',
      'ALLOW',
      'Valid non-expired approval matches action digest',
      [{ digestMatch: true }],
    );
  }

  return createGuardVerdict(
    'required_approval',
    'HOLD',
    'Human approval required before execution',
    [],
  );
}
