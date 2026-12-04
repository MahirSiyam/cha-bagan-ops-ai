import { createGuardVerdict } from '../../value-objects/safety-decision.js';

/**
 * Blast-radius guard — refuse unbounded / SEV-1 without confinement evidence.
 * @type {import('./guard-types.js').SafetyGuard}
 */
export function blastRadiusGuard(context) {
  const actionBlast = context.action?.blastRadius ?? {};
  const assessment = context.blastAssessment ?? actionBlast;
  const userFailed = Number(
    assessment.userFailedRequests ?? assessment.user_failed_requests ?? 0,
  );
  const services = assessment.affectedServices ?? assessment.affected_services ?? [];
  const pods = assessment.affectedPods ?? assessment.affected_pods ?? [];
  const unbounded =
    assessment.unbounded === true ||
    (Array.isArray(services) && services.length > 4 && userFailed > 100);

  if (unbounded) {
    return createGuardVerdict(
      'blast_radius',
      'REFUSE',
      'Blast radius is unbounded relative to evidence — refuse automated remediation',
      [{ services, userFailed, unbounded: true }],
    );
  }

  const severity = String(assessment.severity ?? context.action?.preconditions?.severity ?? '');
  if (severity === 'SEV-1' && (pods.length === 0 || services.length > 2)) {
    return createGuardVerdict(
      'blast_radius',
      'HOLD',
      'SEV-1 blast radius requires human approval',
      [{ severity, services, pods }],
    );
  }

  return createGuardVerdict(
    'blast_radius',
    'ALLOW',
    'Blast radius within evidenced bounds',
    [{ services, pods, userFailed }],
  );
}
