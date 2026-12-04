import { createGuardVerdict } from '../../value-objects/safety-decision.js';

/**
 * Extension point: sync-window policy (future). Default ALLOW when unset.
 * @type {import('./guard-types.js').SafetyGuard}
 */
export function syncWindowGuard(context) {
  if (context.withinSyncWindow === false) {
    return createGuardVerdict(
      'sync_window',
      'HOLD',
      'Outside allowed sync window — defer to human approval (extensible policy)',
      [{ withinSyncWindow: false }],
    );
  }
  return createGuardVerdict(
    'sync_window',
    'ALLOW',
    'Sync-window policy not restricting (extension point)',
    [{ withinSyncWindow: context.withinSyncWindow ?? null }],
  );
}
