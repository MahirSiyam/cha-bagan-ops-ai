import { createGuardVerdict } from '../../value-objects/safety-decision.js';

/**
 * Idempotency classification guard.
 * @type {import('./guard-types.js').SafetyGuard}
 */
export function idempotencyGuard(context) {
  const cls = String(context.action?.idempotency ?? '');
  if (!cls) {
    return createGuardVerdict(
      'idempotency',
      'REFUSE',
      'Missing idempotency classification',
      [],
    );
  }
  if (cls === 'IRREVERSIBLE') {
    return createGuardVerdict(
      'idempotency',
      'HOLD',
      'IRREVERSIBLE actions require human approval',
      [{ idempotency: cls }],
    );
  }
  if (cls === 'NON_IDEMPOTENT') {
    return createGuardVerdict(
      'idempotency',
      'HOLD',
      'NON_IDEMPOTENT actions require human approval before retry/execute',
      [{ idempotency: cls }],
    );
  }
  return createGuardVerdict(
    'idempotency',
    'ALLOW',
    'Action classified IDEMPOTENT',
    [{ idempotency: cls }],
  );
}
