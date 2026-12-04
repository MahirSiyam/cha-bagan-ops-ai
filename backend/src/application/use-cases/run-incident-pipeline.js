import { createIncidentTransitionService } from '../services/incident-transition.service.js';

/**
 * Lightweight R1–R6 pipeline orchestrator for integration tests / demo flows.
 * Each stage remains independently invokable; this sequences them when deps are provided.
 *
 * @param {{
 *   detectAnomaly?: Function,
 *   investigateIncident?: Function,
 *   assessBlastRadius?: Function,
 *   determineSeverity?: Function,
 *   proposeRemediation?: Function,
 *   evaluateActionSafety?: Function,
 *   approveAction?: Function,
 *   executeRemediation?: Function,
 *   verifyRecovery?: Function,
 *   closeIncident?: Function,
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createRunIncidentPipeline(deps) {
  const transitions = createIncidentTransitionService({
    incidents: deps.incidents,
    audit: deps.audit,
    clock: deps.clock,
  });

  /**
   * @param {{
   *   stages: Array<'detect'|'investigate'|'blast'|'severity'|'propose'|'approve'|'execute'|'verify'|'close'>,
   *   context: Record<string, unknown>,
   * }} input
   */
  return async function runIncidentPipeline(input) {
    /** @type {Record<string, unknown>} */
    const ctx = { ...input.context };
    /** @type {string[]} */
    const completed = [];

    for (const stage of input.stages) {
      if (stage === 'detect' && deps.detectAnomaly) {
        ctx.detect = await deps.detectAnomaly(ctx.detectInput ?? ctx);
        completed.push('detect');
      } else if (stage === 'investigate' && deps.investigateIncident) {
        ctx.investigate = await deps.investigateIncident({
          incidentId: ctx.incidentId,
          ...(ctx.investigateInput ?? {}),
        });
        completed.push('investigate');
      } else if (stage === 'blast' && deps.assessBlastRadius) {
        ctx.blast = await deps.assessBlastRadius({
          incidentId: ctx.incidentId,
          ...(ctx.blastInput ?? {}),
        });
        completed.push('blast');
      } else if (stage === 'severity' && deps.determineSeverity) {
        ctx.severity = await deps.determineSeverity({
          incidentId: ctx.incidentId,
          ...(ctx.severityInput ?? {}),
        });
        completed.push('severity');
      } else if (stage === 'propose' && deps.proposeRemediation) {
        // Ensure PLANNING before propose when still ATTRIBUTED.
        const incident = await deps.incidents.findById(String(ctx.incidentId));
        if (incident?.status === 'ATTRIBUTED') {
          await transitions.transition({
            incidentId: incident.id,
            toStatus: 'PLANNING',
            actorLabel: 'pipeline',
            note: 'Pipeline advancing to PLANNING',
          });
        }
        ctx.propose = await deps.proposeRemediation({
          incidentId: ctx.incidentId,
          useLlm: false,
          ...(ctx.proposeInput ?? {}),
        });
        completed.push('propose');
      } else if (stage === 'approve' && deps.approveAction) {
        ctx.approve = await deps.approveAction(ctx.approveInput);
        completed.push('approve');
      } else if (stage === 'execute' && deps.executeRemediation) {
        ctx.execute = await deps.executeRemediation(ctx.executeInput);
        completed.push('execute');
      } else if (stage === 'verify' && deps.verifyRecovery) {
        ctx.verify = await deps.verifyRecovery({
          incidentId: ctx.incidentId,
          executionId:
            ctx.execute?.executionId ?? ctx.verifyInput?.executionId,
          ...(ctx.verifyInput ?? {}),
        });
        completed.push('verify');
      } else if (stage === 'close' && deps.closeIncident) {
        const closeInput = {
          ...(ctx.closeInput ?? {}),
          incidentId: ctx.closeInput?.incidentId ?? ctx.incidentId,
          verificationId:
            ctx.closeInput?.verificationId ??
            ctx.verify?.verification?.id ??
            null,
        };
        ctx.close = await deps.closeIncident(closeInput);
        completed.push('close');
      }
    }

    return { completed, context: ctx };
  };
}
