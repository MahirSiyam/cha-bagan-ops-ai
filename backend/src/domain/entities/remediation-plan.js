import { DomainError } from '../errors/domain-error.js';
import { createRemediationAction } from './remediation-action.js';

/**
 * RemediationPlan aggregate root (AI proposes; humans approve; no execution here).
 *
 * @typedef {object} RemediationPlanEntity
 * @property {string} id
 * @property {string} incidentId
 * @property {number} version
 * @property {'PROPOSED'|'APPROVED'|'REJECTED'|'SUPERSEDED'|'COMPLETED'|'ESCALATED'} status
 * @property {string} summary
 * @property {import('./remediation-action.js').RemediationActionEntity[]} actions
 * @property {string} [createdAt]
 * @property {string|null} [rationale]
 * @property {string[]} [evidenceIds]
 */

/**
 * @param {{
 *   id: string,
 *   incidentId: string,
 *   version: number,
 *   summary: string,
 *   status?: RemediationPlanEntity['status'],
 *   actions?: Array<Parameters<typeof createRemediationAction>[0]>,
 *   createdAt?: string,
 *   rationale?: string|null,
 *   evidenceIds?: string[],
 * }} input
 * @returns {RemediationPlanEntity}
 */
export function createRemediationPlan(input) {
  if (!input.incidentId) {
    throw new DomainError('incidentId is required', { code: 'INVALID_PLAN' });
  }
  if (!(input.version > 0)) {
    throw new DomainError('plan version must be > 0', { code: 'INVALID_PLAN' });
  }
  if (!input.summary) {
    throw new DomainError('summary is required', { code: 'INVALID_PLAN' });
  }

  const actions = (input.actions ?? []).map((action, index) =>
    createRemediationAction({
      ...action,
      incidentId: input.incidentId,
      planId: input.id,
      position: action.position ?? index + 1,
    }),
  );

  return Object.freeze({
    id: input.id,
    incidentId: input.incidentId,
    version: input.version,
    status: input.status ?? 'PROPOSED',
    summary: input.summary,
    actions: Object.freeze(actions),
    createdAt: input.createdAt,
    rationale: input.rationale ?? null,
    evidenceIds: Object.freeze([...(input.evidenceIds ?? [])]),
  });
}

/**
 * Editing creates a new plan version; previous approvals on changed digests are invalid.
 *
 * @param {RemediationPlanEntity} previous
 * @param {{
 *   id: string,
 *   summary?: string,
 *   actions: Array<Parameters<typeof createRemediationAction>[0]>,
 *   rationale?: string,
 * }} edit
 * @returns {{ plan: RemediationPlanEntity, superseded: RemediationPlanEntity, invalidatedDigests: string[] }}
 */
export function editRemediationPlan(previous, edit) {
  if (previous.status === 'COMPLETED') {
    throw new DomainError('Cannot edit a completed plan', {
      code: 'PLAN_NOT_EDITABLE',
    });
  }

  const previousDigests = new Set(previous.actions.map((a) => a.actionDigest));
  const next = createRemediationPlan({
    id: edit.id,
    incidentId: previous.incidentId,
    version: previous.version + 1,
    status: 'PROPOSED',
    summary: edit.summary ?? previous.summary,
    actions: edit.actions,
    rationale: edit.rationale ?? previous.rationale,
    evidenceIds: [...previous.evidenceIds],
  });

  const nextDigests = new Set(next.actions.map((a) => a.actionDigest));
  const invalidatedDigests = [...previousDigests].filter((d) => !nextDigests.has(d));

  const superseded = Object.freeze({
    ...previous,
    status: /** @type {const} */ ('SUPERSEDED'),
  });

  return { plan: next, superseded, invalidatedDigests };
}
