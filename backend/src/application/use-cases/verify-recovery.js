import { randomUUID } from 'node:crypto';
import { verifyRecovery } from '../../domain/engines/recovery-verification.engine.js';
import { createIncidentTransitionService } from '../services/incident-transition.service.js';
import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';
import { DEFAULT_OBJECTIVE } from '../../domain/value-objects/service-topology.js';

/**
 * VerifyRecovery — fresh post-remediation telemetry via ports + R1 engine.
 * Records action success, cause removed, symptom resolved, recovery verified separately.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   executions: import('../ports/out/execution-repository.js').ExecutionRepository,
 *   verifications: import('../ports/out/verification-repository.js').VerificationRepository,
 *   attributions?: import('../ports/out/attribution-repository.js').AttributionRepository | null,
 *   blastRadius?: import('../ports/out/blast-radius-repository.js').BlastRadiusRepository | null,
 *   postActionTelemetry: import('../ports/out/post-action-telemetry.js').PostActionTelemetry,
 *   remediation?: import('../ports/out/remediation-repository.js').RemediationRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 *   maxRecoveryAttempts?: number,
 *   verificationWindowSeconds?: number,
 * }} deps
 */
export function createVerifyRecovery(deps) {
  const transitions = createIncidentTransitionService({
    incidents: deps.incidents,
    audit: deps.audit,
    clock: deps.clock,
  });
  const maxRecoveryAttempts = deps.maxRecoveryAttempts ?? 3;
  const verificationWindowSeconds = deps.verificationWindowSeconds ?? 900;

  /**
   * @param {{
   *   incidentId: string,
   *   executionId?: string|null,
   *   objective?: number,
   *   recoveryTarget?: object,
   *   persist?: boolean,
   * }} input
   */
  return async function verifyRecoveryUseCase(input) {
    if (!deps.incidents || !deps.verifications || !deps.postActionTelemetry) {
      throw new DependencyUnavailableError('Verification dependencies unavailable');
    }

    const incident = await deps.incidents.findById(input.incidentId);
    if (!incident) {
      throw new NotFoundError(`Incident ${input.incidentId} not found`);
    }

    /** @type {import('../ports/out/execution-repository.js').ActionExecution|null} */
    let execution = null;
    if (input.executionId) {
      execution = await deps.executions.findById(input.executionId);
    } else if (deps.executions) {
      const list = await deps.executions.listByIncident(incident.id);
      execution =
        [...list].reverse().find((e) => e.status === 'SUCCEEDED') ??
        list[list.length - 1] ??
        null;
    }

    /** @type {object|null} */
    let attribution = null;
    if (deps.attributions) {
      const list = await deps.attributions.listByIncident(incident.id);
      attribution =
        list.find((a) => a.status === 'CONFIRMED') ??
        list.find((a) => a.status === 'PROPOSED') ??
        null;
    }

    /** @type {string[]} */
    let affectedPods = [];
    if (deps.blastRadius) {
      const assessments = await deps.blastRadius.listByIncident(incident.id);
      const latest = assessments[assessments.length - 1];
      if (Array.isArray(latest?.affectedPods)) {
        affectedPods = latest.affectedPods.map(String);
      }
    }

    const windowEnd = deps.clock.nowIso();
    const windowStart = new Date(
      Date.parse(windowEnd) - verificationWindowSeconds * 1000,
    ).toISOString();

    const telemetry = await deps.postActionTelemetry.query({
      runId: incident.runId,
      serviceId: incident.serviceId,
      causalServiceId: attribution?.causalServiceId ?? undefined,
      windowStart,
      windowEnd,
      executionId: execution?.id ?? null,
    });

    const priorVerifications = await deps.verifications.listByIncident(incident.id);
    const failedAttempts = priorVerifications.filter((v) => v.result === 'FAILED').length;

    const result = verifyRecovery({
      serviceId: incident.serviceId,
      causalServiceId: attribution?.causalServiceId ?? null,
      causeType: attribution?.causeType ?? null,
      affectedPods,
      executionSucceeded: execution?.status === 'SUCCEEDED',
      telemetryAvailable: telemetry.available,
      telemetryStale: telemetry.stale,
      observations: telemetry.observations,
      objective: input.objective ?? DEFAULT_OBJECTIVE,
      windowStart,
      windowEnd,
      recoveryTarget: input.recoveryTarget,
      simulatedConfigSnapshot: telemetry.simulatedConfigSnapshot,
    });

    /** @type {import('../ports/out/verification-repository.js').VerificationRecord|null} */
    let verification = null;
    /** @type {string|null} */
    let nextStatus = null;

    if (input.persist !== false) {
      verification = await deps.verifications.append({
        id: randomUUID(),
        runId: incident.runId,
        incidentId: incident.id,
        executionId: execution?.id ?? null,
        evaluationId: null,
        causeRemoved: result.causeRemoved,
        symptomResolved: result.symptomResolved,
        result: result.result,
        reason: result.reason,
        evidence: {
          indicator: result.indicator,
          evaluation: result.evaluation,
          samples: result.evidence,
          actionExecutionSuccess: result.actionExecutionSuccess,
          recoveryVerified: result.recoveryVerified,
          telemetrySource: telemetry.source,
          attempt: failedAttempts + (result.result === 'FAILED' ? 1 : 0),
        },
        verifiedAt: deps.clock.nowIso(),
      });

      if (incident.status === 'EXECUTING' || incident.status === 'VERIFYING') {
        // Ensure VERIFYING while evaluating / after execution.
        if (incident.status === 'EXECUTING') {
          await transitions.transition({
            incidentId: incident.id,
            toStatus: 'VERIFYING',
            actorLabel: 'verify-recovery',
            note: 'Entered verification after execution',
          });
        }
      }

      if (result.result === 'PASSED') {
        // Stay in VERIFYING — human closure required for RESOLVED.
        nextStatus = 'VERIFYING';
      } else if (result.result === 'FAILED') {
        const attempts = failedAttempts + 1;
        if (attempts >= maxRecoveryAttempts) {
          nextStatus = 'ESCALATED';
          await transitions.transition({
            incidentId: incident.id,
            toStatus: 'ESCALATED',
            actorLabel: 'verify-recovery',
            note: `Recovery attempts exhausted (${attempts}/${maxRecoveryAttempts})`,
            metadata: { verificationId: verification.id, attempts },
          });
        } else {
          const hasAnotherPlan = await hasJustifiedNextPlan(
            deps,
            incident.id,
            execution?.actionId ?? null,
          );
          if (hasAnotherPlan) {
            nextStatus = 'PLANNING';
            await transitions.transition({
              incidentId: incident.id,
              toStatus: 'PLANNING',
              actorLabel: 'verify-recovery',
              note: 'Failed recovery — returning to planning for justified alternate action',
              metadata: { verificationId: verification.id, attempts },
            });
          } else {
            nextStatus = 'ESCALATED';
            await transitions.transition({
              incidentId: incident.id,
              toStatus: 'ESCALATED',
              actorLabel: 'verify-recovery',
              note: 'Failed recovery with no justified alternate plan — escalating',
              metadata: { verificationId: verification.id, attempts },
            });
          }
        }
      }
      // INSUFFICIENT_DATA: keep open in VERIFYING; do not fake recovery.

      if (deps.audit) {
        await deps.audit.append({
          incidentId: incident.id,
          eventType: 'recovery.verified',
          actorId: null,
          actorLabel: 'verify-recovery',
          entityType: 'verification',
          entityId: verification.id,
          note: result.reason,
          beforeState: {
            actionExecutionSuccess: result.actionExecutionSuccess,
          },
          afterState: {
            result: result.result,
            causeRemoved: result.causeRemoved,
            symptomResolved: result.symptomResolved,
            recoveryVerified: result.recoveryVerified,
            nextStatus,
          },
        });
      }
    }

    return {
      incidentId: incident.id,
      verification,
      ...result,
      failedAttemptCount: failedAttempts + (result.result === 'FAILED' ? 1 : 0),
      maxRecoveryAttempts,
      nextStatus,
      telemetrySource: telemetry.source,
      verifiedAt: deps.clock.nowIso(),
    };
  };
}

/**
 * Never retry the same failed plan indefinitely — require a different action/plan.
 * @param {object} deps
 * @param {string} incidentId
 * @param {string|null} failedActionId
 */
async function hasJustifiedNextPlan(deps, incidentId, failedActionId) {
  if (!deps.remediation) return false;
  const plans = await deps.remediation.listPlansByIncident(incidentId);
  const active = plans.filter((p) =>
    ['PROPOSED', 'APPROVED'].includes(p.status),
  );
  for (const plan of active) {
    const actions = await deps.remediation.listActionsByPlan(plan.id);
    if (actions.some((a) => a.id !== failedActionId)) {
      return true;
    }
  }
  // A newer proposed plan than the failed action's plan counts.
  return plans.some((p) => p.status === 'PROPOSED');
}
