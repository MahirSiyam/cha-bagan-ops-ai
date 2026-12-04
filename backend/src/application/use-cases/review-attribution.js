import { assertPermission } from './authorize-permission.js';
import {
  DependencyUnavailableError,
  NotFoundError,
  ConflictError,
} from '../../domain/errors/http-domain-error.js';

/**
 * ReviewAttribution — human confirm / decline of a proposed attribution.
 * Records operator corrections; AI never confirms itself.
 *
 * @param {{
 *   attributions: import('../ports/out/attribution-repository.js').AttributionRepository,
 *   incidents?: import('../ports/out/incident-repository.js').IncidentRepository | null,
 *   aiAnalysis?: import('../ports/out/ai-analysis-repository.js').AiAnalysisRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createReviewAttribution(deps) {
  /**
   * @param {{
   *   operatorRole: import('../../domain/value-objects/operator-role.js').OperatorRole,
   *   operatorId: string,
   *   attributionId: string,
   *   decision: 'CONFIRMED'|'DECLINED',
   *   reviewNote?: string,
   *   correctedCategory?: string,
   *   correctedExplanation?: string,
   * }} input
   */
  return async function reviewAttribution(input) {
    assertPermission(input.operatorRole, 'REVIEW_ATTRIBUTION');

    if (!deps.attributions) {
      throw new DependencyUnavailableError('Attribution store unavailable');
    }

    const existing = await deps.attributions.findById(input.attributionId);
    if (!existing) {
      throw new NotFoundError(`Attribution ${input.attributionId} not found`);
    }
    if (existing.status !== 'PROPOSED') {
      throw new ConflictError(
        `Attribution ${input.attributionId} is ${existing.status}, expected PROPOSED`,
      );
    }

    const reviewedAt = deps.clock.nowIso();
    const updated = await deps.attributions.save({
      ...existing,
      status: input.decision,
      reviewerId: input.operatorId,
      reviewedAt,
      reviewNote: input.reviewNote ?? null,
      explanation: input.correctedExplanation ?? existing.explanation,
    });

    if (deps.incidents) {
      const incident = await deps.incidents.findById(existing.incidentId);
      if (incident) {
        await deps.incidents.save({
          ...incident,
          category: input.correctedCategory ?? incident.category,
          decisionStatus:
            input.decision === 'CONFIRMED' ? 'CONFIRMED' : 'REJECTED',
          status:
            input.decision === 'CONFIRMED'
              ? 'ATTRIBUTED'
              : incident.status === 'ATTRIBUTED'
                ? 'NEEDS_REVIEW'
                : incident.status,
          updatedAt: reviewedAt,
          version: incident.version + 1,
        });
      }
    }

    if (deps.aiAnalysis && existing.analysisId) {
      const run = await deps.aiAnalysis.findById(existing.analysisId);
      if (run) {
        await deps.aiAnalysis.save({
          ...run,
          status: input.decision === 'CONFIRMED' ? 'SUCCEEDED' : 'REJECTED',
          validatedOutput: {
            ...(run.validatedOutput && typeof run.validatedOutput === 'object'
              ? run.validatedOutput
              : {}),
            operatorCorrection: {
              decision: input.decision,
              reviewNote: input.reviewNote ?? null,
              correctedCategory: input.correctedCategory ?? null,
              correctedExplanation: input.correctedExplanation ?? null,
              reviewerId: input.operatorId,
              reviewedAt,
            },
          },
          completedAt: reviewedAt,
        });
      }
    }

    if (deps.audit) {
      await deps.audit.append({
        incidentId: existing.incidentId,
        eventType: 'attribution.reviewed',
        actorId: input.operatorId,
        actorLabel: input.operatorRole,
        entityType: 'attribution',
        entityId: existing.id,
        note: input.reviewNote ?? input.decision,
        beforeState: { status: existing.status },
        afterState: {
          status: updated.status,
          correctedCategory: input.correctedCategory ?? null,
        },
      });
    }

    return { attribution: updated };
  };
}
