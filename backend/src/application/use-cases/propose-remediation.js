import { randomUUID } from 'node:crypto';
import { planRemediation } from '../../domain/engines/remediation-planning.engine.js';
import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * ProposeRemediation — LLM may suggest candidates; backend ladder policies select actions.
 * Does not execute actions.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   remediation: import('../ports/out/remediation-repository.js').RemediationRepository,
 *   attributions?: import('../ports/out/attribution-repository.js').AttributionRepository | null,
 *   blastRadius?: import('../ports/out/blast-radius-repository.js').BlastRadiusRepository | null,
 *   evidence?: import('../ports/out/evidence-repository.js').EvidenceRepository | null,
 *   reasoning?: import('../ports/out/reasoning.js').Reasoning | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   configObjects?: import('../ports/out/config-object-repository.js').ConfigObjectRepository | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createProposeRemediation(deps) {
  /**
   * @param {{
   *   incidentId: string,
   *   controllerOwned?: boolean,
   *   persist?: boolean,
   *   useLlm?: boolean,
   * }} input
   */
  return async function proposeRemediation(input) {
    if (!deps.incidents || !deps.remediation) {
      throw new DependencyUnavailableError('Remediation dependencies unavailable');
    }

    const incident = await deps.incidents.findById(input.incidentId);
    if (!incident) {
      throw new NotFoundError(`Incident ${input.incidentId} not found`);
    }

    /** @type {object|null} */
    let attribution = null;
    if (deps.attributions) {
      const list = await deps.attributions.listByIncident(incident.id);
      const preferred =
        list.find((a) => a.status === 'CONFIRMED') ??
        list.find((a) => a.status === 'PROPOSED') ??
        null;
      if (preferred) {
        attribution = {
          causalServiceId: preferred.causalServiceId,
          causalComponent: preferred.causalComponent,
          causeType: preferred.causeType,
          status: preferred.status,
        };
      }
    }

    /** @type {object|null} */
    let blast = null;
    if (deps.blastRadius) {
      const assessments = await deps.blastRadius.listByIncident(incident.id);
      blast = assessments[assessments.length - 1] ?? null;
      if (blast) {
        blast = {
          affectedServices: blast.affectedServices,
          affectedPods: blast.affectedPods,
          affectedRoutes: blast.affectedRoutes,
          userFailedRequests: blast.userFailedRequests,
          amplification: {
            loadAmplification: blast.loadAmplification,
            totalAttempts: blast.totalAttempts,
            retryAttempts: blast.retryAttempts,
          },
        };
      }
    }

    /** @type {string[]} */
    let evidenceIds = [];
    if (deps.evidence) {
      const rows = await deps.evidence.listByRun(incident.runId);
      evidenceIds = rows.map((r) => r.id);
    }

    /** @type {Array<object>} */
    let llmCandidates = [];
    /** @type {string|null} */
    let llmRationale = null;
    if (input.useLlm !== false && deps.reasoning) {
      try {
        const proposal = await deps.reasoning.propose({
          prompt: `Propose least-invasive remediation ladder actions for service ${incident.serviceId}. Return JSON hypotheses only. Do not execute.`,
          context: {
            incidentId: incident.id,
            attribution,
            blast,
            severity: incident.severity,
          },
          correlationId: incident.id,
        });
        llmRationale = proposal.rawNormalizedSummary ?? null;
        llmCandidates = (proposal.hypotheses ?? []).map((h) => ({
          ladder: guessLadder(h.statement),
          target: incident.serviceId,
          arguments: { note: h.statement },
          expectedOutcome: h.statement,
          evidenceReferences: h.evidenceRefs ?? [],
          requiresApproval: true,
          idempotency: 'NON_IDEMPOTENT',
          reversible: true,
          compensation: { type: 'MANUAL' },
          riskAssessment: 'MEDIUM — LLM candidate pending policy filter',
        }));
      } catch {
        llmCandidates = [];
      }
    }

    const existing = await deps.remediation.listPlansByIncident(incident.id);
    const version = existing.length + 1;
    const planId = randomUUID();

    const { plan } = planRemediation({
      planId,
      incidentId: incident.id,
      version,
      serviceId: incident.serviceId,
      attribution,
      blastRadius: blast,
      severity: incident.severity,
      evidenceIds,
      controllerOwned: Boolean(input.controllerOwned),
      llmCandidates,
      rationale: llmRationale,
    });

    /** @type {import('../ports/out/remediation-repository.js').RemediationPlan|null} */
    let savedPlan = null;
    /** @type {import('../ports/out/remediation-repository.js').RemediationActionRecord[]} */
    const savedActions = [];

    if (input.persist !== false) {
      savedPlan = await deps.remediation.savePlan({
        id: plan.id,
        incidentId: plan.incidentId,
        version: plan.version,
        status: plan.status,
        summary: plan.summary,
      });

      for (const action of plan.actions) {
        const actionId = randomUUID();
        const targetObjectId =
          action.targetObjectId ?? (await resolveTargetObjectId(deps, action.target));
        const saved = await deps.remediation.appendAction({
          id: actionId,
          incidentId: action.incidentId,
          planId: plan.id,
          position: action.position,
          ladder: action.ladder,
          targetObjectId,
          target: action.target,
          arguments: {
            ...action.arguments,
            _meta: {
              evidenceReferences: action.evidenceReferences,
              riskAssessment: action.riskAssessment,
              requiresApproval: action.requiresApproval,
            },
          },
          actionDigest: action.actionDigest,
          idempotency: action.idempotency,
          reversible: action.reversible,
          blastRadius: action.blastRadius,
          preconditions: action.preconditions,
          compensation: action.compensation,
          expectedOutcome: action.expectedOutcome,
        });
        savedActions.push(saved);
      }

      // Move incident toward PLANNING when allowed.
      if (incident.status === 'ATTRIBUTED') {
        await deps.incidents.save({
          ...incident,
          status: 'PLANNING',
          updatedAt: deps.clock.nowIso(),
          version: incident.version + 1,
        });
      }

      if (deps.audit) {
        await deps.audit.append({
          incidentId: incident.id,
          eventType: 'remediation.proposed',
          actorId: null,
          actorLabel: 'remediation-planner',
          entityType: 'remediation_plan',
          entityId: plan.id,
          note: plan.summary,
          beforeState: null,
          afterState: {
            planId: plan.id,
            version: plan.version,
            ladders: savedActions.map((a) => a.ladder),
            llmUsed: llmCandidates.length > 0,
          },
        });
      }
    }

    return {
      plan: savedPlan ?? {
        id: plan.id,
        incidentId: plan.incidentId,
        version: plan.version,
        status: plan.status,
        summary: plan.summary,
        createdAt: deps.clock.nowIso(),
      },
      actions: savedActions.length
        ? savedActions
        : plan.actions.map((a) => ({
            id: a.id,
            incidentId: a.incidentId,
            planId: a.planId,
            position: a.position,
            ladder: a.ladder,
            targetObjectId: a.targetObjectId,
            target: a.target,
            arguments: a.arguments,
            actionDigest: a.actionDigest,
            idempotency: a.idempotency,
            reversible: a.reversible,
            blastRadius: a.blastRadius,
            preconditions: a.preconditions,
            compensation: a.compensation,
            expectedOutcome: a.expectedOutcome,
            createdAt: deps.clock.nowIso(),
          })),
      rationale: llmRationale,
      proposedAt: deps.clock.nowIso(),
    };
  };
}

const OBJECT_KIND_PREFERENCE = [
  'DestinationRule',
  'Deployment',
  'Rollout',
  'VirtualService',
  'Service',
];

/**
 * Bind an action to a concrete managed config object when the target is a known
 * service. Deterministic (fixed kind preference); never invents an object id.
 * The action digest is unaffected (it covers ladder, target and arguments only).
 *
 * @param {{ configObjects?: import('../ports/out/config-object-repository.js').ConfigObjectRepository | null }} deps
 * @param {string} target
 * @returns {Promise<string|null>}
 */
async function resolveTargetObjectId(deps, target) {
  if (!deps.configObjects || !target) return null;
  try {
    const objects = await deps.configObjects.listByService(target);
    if (objects.length === 0) return null;
    const rank = (kind) => {
      const idx = OBJECT_KIND_PREFERENCE.indexOf(kind);
      return idx < 0 ? OBJECT_KIND_PREFERENCE.length : idx;
    };
    const [best] = [...objects].sort(
      (a, b) => rank(a.kind) - rank(b.kind) || a.name.localeCompare(b.name),
    );
    return best.id;
  } catch {
    return null;
  }
}

/**
 * @param {string} statement
 */
function guessLadder(statement) {
  const s = String(statement).toLowerCase();
  if (s.includes('escalat')) return 'ESCALATE';
  if (s.includes('quarantine') || s.includes('isolat')) return 'QUARANTINE';
  if (s.includes('roll') || s.includes('revert')) return 'ROLL_BACK';
  if (s.includes('fallback') || s.includes('fall_back')) return 'FALL_BACK';
  if (s.includes('circuit')) return 'CIRCUIT_BREAK';
  if (s.includes('refresh') || s.includes('resync')) return 'REFRESH';
  if (s.includes('retry') || s.includes('backoff')) return 'RETRY_BACKOFF';
  return 'ESCALATE';
}
