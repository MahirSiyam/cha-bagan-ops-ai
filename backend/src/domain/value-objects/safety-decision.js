/**
 * Safety classification outcomes (diagram: ALLOW / HOLD / REFUSE).
 * Persist HOLD as DB enum REQUIRE_APPROVAL.
 *
 * @typedef {'ALLOW'|'HOLD'|'REFUSE'} SafetyDecisionKind
 *
 * @typedef {object} GuardVerdict
 * @property {string} guard
 * @property {SafetyDecisionKind} decision
 * @property {string} reason
 * @property {unknown[]} evidence
 *
 * @typedef {object} SafetyDecision
 * @property {SafetyDecisionKind} decision
 * @property {GuardVerdict[]} guards
 * @property {string} reason
 * @property {string[]} refusingGuards
 * @property {string[]} holdingGuards
 */

/** @type {readonly SafetyDecisionKind[]} */
export const SAFETY_DECISIONS = Object.freeze(['ALLOW', 'HOLD', 'REFUSE']);

/**
 * Conservative aggregation: REFUSE never overridden by ALLOW/HOLD.
 * HOLD never overridden by ALLOW.
 *
 * @param {GuardVerdict[]} verdicts
 * @returns {SafetyDecision}
 */
export function aggregateSafetyDecisions(verdicts) {
  const guards = [...(verdicts ?? [])];
  const refusingGuards = guards
    .filter((g) => g.decision === 'REFUSE')
    .map((g) => g.guard);
  const holdingGuards = guards
    .filter((g) => g.decision === 'HOLD')
    .map((g) => g.guard);

  /** @type {SafetyDecisionKind} */
  let decision = 'ALLOW';
  if (refusingGuards.length > 0) {
    decision = 'REFUSE';
  } else if (holdingGuards.length > 0) {
    decision = 'HOLD';
  }

  const reasonParts = [];
  if (decision === 'REFUSE') {
    reasonParts.push(
      `REFUSE from: ${refusingGuards.join(', ')} (cannot be overridden by ALLOW)`,
    );
  } else if (decision === 'HOLD') {
    reasonParts.push(`HOLD / human approval required from: ${holdingGuards.join(', ')}`);
  } else {
    reasonParts.push('All guards ALLOW — safe for autonomous execution path');
  }

  return {
    decision,
    guards,
    reason: reasonParts.join('; '),
    refusingGuards,
    holdingGuards,
  };
}

/**
 * Map domain HOLD → persistence enum REQUIRE_APPROVAL.
 * @param {SafetyDecisionKind} decision
 * @returns {'ALLOW'|'REQUIRE_APPROVAL'|'REFUSE'}
 */
export function toPersistenceSafetyDecision(decision) {
  if (decision === 'HOLD') return 'REQUIRE_APPROVAL';
  return decision;
}

/**
 * @param {'ALLOW'|'REQUIRE_APPROVAL'|'REFUSE'|string} value
 * @returns {SafetyDecisionKind}
 */
export function fromPersistenceSafetyDecision(value) {
  if (value === 'REQUIRE_APPROVAL') return 'HOLD';
  if (value === 'ALLOW' || value === 'REFUSE' || value === 'HOLD') return value;
  return 'REFUSE';
}

/**
 * @param {string} guard
 * @param {SafetyDecisionKind} decision
 * @param {string} reason
 * @param {unknown[]} [evidence]
 * @returns {GuardVerdict}
 */
export function createGuardVerdict(guard, decision, reason, evidence = []) {
  return { guard, decision, reason, evidence };
}
