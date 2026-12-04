import { createGuardVerdict } from '../../value-objects/safety-decision.js';

/**
 * Declared emergency changes require human approval (HOLD).
 * @type {import('./guard-types.js').SafetyGuard}
 */
export function emergencyChangeGuard(context) {
  const pattern = String(context.policy?.emergencyPattern ?? '^EMERGENCY-');
  let regex;
  try {
    regex = new RegExp(pattern);
  } catch {
    regex = /^EMERGENCY-/;
  }

  const emergencyChanges = (context.recentChanges ?? []).filter((change) => {
    if (change.isEmergency === true) return true;
    const recordId = String(change.emergencyRecordId ?? change.commitMessage ?? '');
    return regex.test(recordId);
  });

  if (context.isEmergency || emergencyChanges.length > 0) {
    return createGuardVerdict(
      'emergency_change',
      'HOLD',
      'Declared emergency change requires human approval',
      [
        {
          emergencyRecordId:
            context.emergencyRecordId ??
            emergencyChanges[0]?.emergencyRecordId ??
            null,
          matches: emergencyChanges.length,
        },
      ],
    );
  }

  return createGuardVerdict(
    'emergency_change',
    'ALLOW',
    'No declared emergency change in scope',
    [],
  );
}
