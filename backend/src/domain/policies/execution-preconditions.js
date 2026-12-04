import { DomainError } from '../errors/domain-error.js';

/** Incident statuses that allow a fresh execution attempt. */
export const EXECUTABLE_INCIDENT_STATUSES = Object.freeze([
  'PLANNING',
  'AWAITING_APPROVAL',
  'EXECUTING',
]);

/** Replay is allowed after the incident has moved on. */
export const REPLAYABLE_INCIDENT_STATUSES = Object.freeze([
  ...EXECUTABLE_INCIDENT_STATUSES,
  'VERIFYING',
  'RESOLVED',
  'ESCALATED',
]);

/**
 * @param {string} status
 * @param {{ replay?: boolean }} [options]
 */
export function assertIncidentAllowsExecution(status, options = {}) {
  const allowed = options.replay
    ? REPLAYABLE_INCIDENT_STATUSES
    : EXECUTABLE_INCIDENT_STATUSES;
  if (!allowed.includes(status)) {
    throw new DomainError(
      `Incident status ${status} does not allow ${options.replay ? 'replay' : 'execution'}`,
      { code: 'INVALID_INCIDENT_STATE' },
    );
  }
}

/**
 * Never mark RESOLVED from execution success — only move toward VERIFYING.
 * @param {string} currentStatus
 * @returns {string|null} next status or null if unchanged
 */
export function nextStatusAfterSuccessfulExecution(currentStatus) {
  if (currentStatus === 'PLANNING' || currentStatus === 'AWAITING_APPROVAL') {
    return 'EXECUTING';
  }
  if (currentStatus === 'EXECUTING') {
    return 'VERIFYING';
  }
  // VERIFYING / RESOLVED / ESCALATED: do not change from execution alone.
  return null;
}

/**
 * Two-step transition helper for PLANNING → EXECUTING → VERIFYING in one flow.
 * @param {string} currentStatus
 * @returns {string[]} ordered transitions to apply
 */
export function executionSuccessTransitions(currentStatus) {
  if (currentStatus === 'PLANNING' || currentStatus === 'AWAITING_APPROVAL') {
    return ['EXECUTING', 'VERIFYING'];
  }
  if (currentStatus === 'EXECUTING') {
    return ['VERIFYING'];
  }
  return [];
}

/**
 * @param {object} action
 * @param {object|null} approval
 * @param {string} nowIso
 */
export function assertApprovalValidForExecution(action, approval, nowIso) {
  const requiresApproval = Boolean(
    action?.requiresApproval ||
      ['ROLL_BACK', 'QUARANTINE', 'CIRCUIT_BREAK', 'FALL_BACK'].includes(
        String(action?.ladder ?? ''),
      ) ||
      action?.arguments?._meta?.requiresApproval === true,
  );

  if (!requiresApproval) {
    return { required: false, approvalId: null };
  }

  if (!approval || approval.decision !== 'APPROVED') {
    throw new DomainError('Valid approval is required before execution', {
      code: 'APPROVAL_REQUIRED',
    });
  }
  if (approval.actionDigest !== action.actionDigest) {
    throw new DomainError('Approval digest does not match action', {
      code: 'APPROVAL_DIGEST_MISMATCH',
    });
  }
  if (approval.expiresAt && Date.parse(approval.expiresAt) <= Date.parse(nowIso)) {
    throw new DomainError('Approval has expired and must not permit execution', {
      code: 'APPROVAL_EXPIRED',
    });
  }
  return { required: true, approvalId: approval.id };
}
