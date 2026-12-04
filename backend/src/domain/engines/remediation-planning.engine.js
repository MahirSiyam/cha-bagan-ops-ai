import { selectRecoveryActions } from '../policies/recovery-ladder.js';
import { createRemediationPlan } from '../entities/remediation-plan.js';
import { createRemediationAction } from '../entities/remediation-action.js';

/**
 * Deterministic remediation planning from attribution + blast radius evidence.
 * LLM may suggest candidates; this engine filters/selects by preconditions.
 *
 * @param {{
 *   planId: string,
 *   incidentId: string,
 *   version?: number,
 *   serviceId: string,
 *   attribution?: object|null,
 *   blastRadius?: object|null,
 *   severity?: string|null,
 *   evidenceIds?: string[],
 *   controllerOwned?: boolean,
 *   llmCandidates?: Array<object>,
 *   summary?: string,
 *   rationale?: string,
 * }} input
 */
export function planRemediation(input) {
  const attribution = input.attribution ?? {};
  const blast = input.blastRadius ?? {};
  const evidenceIds = input.evidenceIds ?? [];

  const ctx = {
    serviceId: input.serviceId,
    causalServiceId: attribution.causalServiceId ?? null,
    causeType: attribution.causeType ?? null,
    causalComponent: attribution.causalComponent ?? null,
    evidenceIds,
    blastRadius: {
      affectedServices: blast.affectedServices ?? [],
      affectedPods: blast.affectedPods ?? [],
      affectedRoutes: blast.affectedRoutes ?? [],
      userFailedRequests: blast.userFailedRequests ?? 0,
      severity: input.severity ?? null,
    },
    severity: input.severity ?? null,
    controllerOwned: Boolean(input.controllerOwned),
    configRegression: attribution.causeType === 'CONFIGURATION',
    retryAmplification: Number(blast.amplification?.loadAmplification ?? 1) > 1.2,
    isolatedPod: (blast.affectedPods?.length ?? 0) === 1,
    canaryFailure: attribution.causeType === 'CANARY',
    upstreamFailure: attribution.causeType === 'DEPENDENCY',
  };

  let drafts = selectRecoveryActions(ctx);

  // Merge LLM candidates only when ladder+target pass precondition filter.
  if (Array.isArray(input.llmCandidates) && input.llmCandidates.length > 0) {
    const allowedLevels = new Set(drafts.map((d) => d.ladder));
    for (const candidate of input.llmCandidates) {
      const level = candidate.ladder ?? candidate.level;
      if (!allowedLevels.has(level) && !isCandidatePreconditioned(candidate, ctx)) {
        continue;
      }
      if (drafts.some((d) => d.ladder === level)) continue;
      drafts.push({
        ladder: level,
        position: drafts.length + 1,
        target: candidate.target ?? input.serviceId,
        arguments: candidate.arguments ?? {},
        expectedOutcome: candidate.expectedOutcome ?? candidate.rationale ?? 'LLM-proposed',
        idempotency: candidate.idempotency ?? 'NON_IDEMPOTENT',
        reversible: candidate.reversible !== false,
        requiresApproval: candidate.requiresApproval !== false,
        riskAssessment: candidate.riskAssessment ?? 'MEDIUM — LLM candidate',
        compensation: candidate.compensation ?? { type: 'MANUAL' },
        preconditions: candidate.preconditions ?? { source: 'llm' },
        blastRadius: ctx.blastRadius,
        evidenceReferences: evidenceIds,
      });
    }
    drafts = drafts.slice(0, 4);
  }

  const actions = drafts.map((draft, index) =>
    createRemediationAction({
      id: draft.id ?? `pending-${index + 1}`,
      incidentId: input.incidentId,
      planId: input.planId,
      position: index + 1,
      ladder: draft.ladder,
      targetObjectId: draft.targetObjectId ?? null,
      target: draft.target,
      arguments: draft.arguments,
      idempotency: draft.idempotency,
      reversible: draft.reversible,
      blastRadius: draft.blastRadius,
      preconditions: draft.preconditions,
      compensation: draft.compensation,
      expectedOutcome: draft.expectedOutcome,
      evidenceReferences: draft.evidenceReferences ?? evidenceIds,
      riskAssessment: draft.riskAssessment,
      requiresApproval: draft.requiresApproval,
    }),
  );

  const plan = createRemediationPlan({
    id: input.planId,
    incidentId: input.incidentId,
    version: input.version ?? 1,
    status: 'PROPOSED',
    summary:
      input.summary ??
      `Remediation plan for ${input.serviceId} (${actions.map((a) => a.ladder).join(' → ')})`,
    actions,
    rationale: input.rationale ?? null,
    evidenceIds,
  });

  return { plan, selectionContext: ctx };
}

/**
 * @param {object} candidate
 * @param {object} ctx
 */
function isCandidatePreconditioned(candidate, ctx) {
  const level = candidate.ladder ?? candidate.level;
  if (level === 'QUARANTINE') return ctx.isolatedPod || ctx.canaryFailure;
  if (level === 'ROLL_BACK') return ctx.configRegression;
  if (level === 'ESCALATE') return true;
  return false;
}
