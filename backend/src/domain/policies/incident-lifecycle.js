import { DomainError } from '../errors/domain-error.js';

/**
 * Pure incident lifecycle state machine (aligned with ops.guard_incident_transition).
 * Processing status is separate from operator decision_status.
 *
 * @typedef {'DETECTED'|'ATTRIBUTING'|'ATTRIBUTED'|'NEEDS_REVIEW'|'PLANNING'|'AWAITING_APPROVAL'|'EXECUTING'|'VERIFYING'|'RESOLVED'|'ESCALATED'} IncidentStatus
 * @typedef {'PENDING'|'CONFIRMED'|'CORRECTED'|'REJECTED'} DecisionStatus
 */

/** @type {readonly IncidentStatus[]} */
export const INCIDENT_STATUSES = Object.freeze([
  'DETECTED',
  'ATTRIBUTING',
  'ATTRIBUTED',
  'NEEDS_REVIEW',
  'PLANNING',
  'AWAITING_APPROVAL',
  'EXECUTING',
  'VERIFYING',
  'RESOLVED',
  'ESCALATED',
]);

/** @type {readonly DecisionStatus[]} */
export const DECISION_STATUSES = Object.freeze([
  'PENDING',
  'CONFIRMED',
  'CORRECTED',
  'REJECTED',
]);

/**
 * Allowed processing-status transitions (SQL-compatible).
 * @type {Readonly<Record<IncidentStatus, readonly IncidentStatus[]>>}
 */
export const ALLOWED_TRANSITIONS = Object.freeze({
  DETECTED: Object.freeze(['ATTRIBUTING']),
  ATTRIBUTING: Object.freeze(['ATTRIBUTED', 'NEEDS_REVIEW']),
  ATTRIBUTED: Object.freeze(['PLANNING', 'NEEDS_REVIEW']),
  NEEDS_REVIEW: Object.freeze(['ATTRIBUTING']),
  PLANNING: Object.freeze([
    'AWAITING_APPROVAL',
    'EXECUTING',
    'ESCALATED',
    'NEEDS_REVIEW',
  ]),
  AWAITING_APPROVAL: Object.freeze(['EXECUTING', 'NEEDS_REVIEW', 'ESCALATED']),
  EXECUTING: Object.freeze(['VERIFYING', 'ESCALATED']),
  VERIFYING: Object.freeze(['RESOLVED', 'PLANNING', 'ESCALATED']),
  ESCALATED: Object.freeze(['PLANNING']),
  RESOLVED: Object.freeze(['ATTRIBUTING']),
});

/**
 * Normal happy-path sequence (approval step optional).
 * DETECTED → ATTRIBUTING → ATTRIBUTED → PLANNING → [AWAITING_APPROVAL] → EXECUTING → VERIFYING → RESOLVED
 */
export const NORMAL_FLOW = Object.freeze([
  'DETECTED',
  'ATTRIBUTING',
  'ATTRIBUTED',
  'PLANNING',
  'AWAITING_APPROVAL',
  'EXECUTING',
  'VERIFYING',
  'RESOLVED',
]);

/**
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
export function canTransition(from, to) {
  if (from === to) return true;
  const allowed = ALLOWED_TRANSITIONS[/** @type {IncidentStatus} */ (from)];
  return Boolean(allowed?.includes(/** @type {IncidentStatus} */ (to)));
}

/**
 * @param {string} from
 * @param {string} to
 */
export function assertTransition(from, to) {
  if (from === to) return;
  if (!canTransition(from, to)) {
    throw new DomainError(`Invalid incident transition: ${from} → ${to}`, {
      code: 'INVALID_INCIDENT_TRANSITION',
    });
  }
}

/**
 * Multi-hop path when SQL requires intermediate states (e.g. PLANNING → EXECUTING → VERIFYING).
 * @param {string} from
 * @param {string} to
 * @returns {string[]} ordered intermediate targets including `to`
 */
export function transitionPath(from, to) {
  if (from === to) return [];
  if (canTransition(from, to)) return [to];

  // Common multi-step shortcuts used by the application (each hop must be allowed).
  /** @type {Record<string, string[]>} */
  const shortcuts = {
    'PLANNING>VERIFYING': ['EXECUTING', 'VERIFYING'],
    'AWAITING_APPROVAL>VERIFYING': ['EXECUTING', 'VERIFYING'],
    'DETECTED>ATTRIBUTED': ['ATTRIBUTING', 'ATTRIBUTED'],
    'DETECTED>PLANNING': ['ATTRIBUTING', 'ATTRIBUTED', 'PLANNING'],
    'ATTRIBUTED>EXECUTING': ['PLANNING', 'EXECUTING'],
    'ATTRIBUTED>VERIFYING': ['PLANNING', 'EXECUTING', 'VERIFYING'],
  };

  const key = `${from}>${to}`;
  const path = shortcuts[key];
  if (!path) {
    throw new DomainError(`No transition path from ${from} to ${to}`, {
      code: 'INVALID_INCIDENT_TRANSITION',
    });
  }

  let cursor = from;
  for (const step of path) {
    assertTransition(cursor, step);
    cursor = step;
  }
  return path;
}

/**
 * Safe-action execution may proceed directly from PLANNING (no approval gate).
 * @param {string} status
 */
export function allowsSafeExecutionFrom(status) {
  return status === 'PLANNING' || status === 'AWAITING_APPROVAL' || status === 'EXECUTING';
}

/**
 * Human closure requires VERIFYING processing status.
 * @param {string} status
 */
export function allowsHumanClosure(status) {
  return status === 'VERIFYING';
}

/**
 * @param {string} status
 */
export function isTerminalOpen(status) {
  return status === 'ESCALATED' || status === 'NEEDS_REVIEW';
}

/**
 * Operator decision_status updates are independent of processing status.
 * @param {string} current
 * @param {string} next
 */
export function assertDecisionStatus(current, next) {
  if (!DECISION_STATUSES.includes(/** @type {DecisionStatus} */ (next))) {
    throw new DomainError(`Invalid decision status: ${next}`, {
      code: 'INVALID_DECISION_STATUS',
    });
  }
  // Allow any transition among decision statuses; processing lifecycle is separate.
  void current;
}
