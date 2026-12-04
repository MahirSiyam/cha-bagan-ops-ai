import { createGuardVerdict } from '../../value-objects/safety-decision.js';

/**
 * Recent human changes within policy window (default 30 minutes) → HOLD.
 * @type {import('./guard-types.js').SafetyGuard}
 */
export function recentHumanChangeGuard(context) {
  const minutes = Number(context.policy?.recentHumanMinutes ?? 30);
  const nowMs = Date.parse(context.nowIso ?? new Date().toISOString());
  const windowMs = minutes * 60_000;
  const recent = (context.recentChanges ?? []).filter((change) => {
    if (String(change.principalType ?? '').toUpperCase() !== 'HUMAN') {
      return false;
    }
    const ts = Date.parse(
      String(change.committedAt ?? change.timestamp ?? change.changedAt ?? ''),
    );
    return !Number.isNaN(ts) && nowMs - ts <= windowMs && nowMs >= ts;
  });

  if (recent.length > 0) {
    return createGuardVerdict(
      'recent_human_change',
      'HOLD',
      `Human change within last ${minutes} minutes requires human approval`,
      recent.map((c) => ({
        id: c.id ?? null,
        author: c.author ?? null,
        committedAt: c.committedAt ?? c.timestamp ?? null,
      })),
    );
  }

  return createGuardVerdict(
    'recent_human_change',
    'ALLOW',
    `No human changes within ${minutes} minutes`,
    [],
  );
}
