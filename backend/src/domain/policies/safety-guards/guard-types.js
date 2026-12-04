/**
 * @typedef {import('../../value-objects/safety-decision.js').GuardVerdict} GuardVerdict
 * @typedef {import('../../value-objects/safety-decision.js').SafetyDecisionKind} SafetyDecisionKind
 *
 * @typedef {object} SafetyGuardContext
 * @property {object} action
 * @property {object|null} [policy]
 * @property {string} [nowIso]
 * @property {Array<object>} [recentChanges]
 * @property {boolean} [controllerOwned]
 * @property {string|null} [controllerName]
 * @property {boolean} [isEmergency]
 * @property {string|null} [emergencyRecordId]
 * @property {import('../../value-objects/operator-role.js').OperatorRole|null} [operatorRole]
 * @property {boolean} [operatorAuthorized]
 * @property {object|null} [blastAssessment]
 * @property {boolean} [withinSyncWindow]
 * @property {string|null} [autonomyLevel]
 * @property {boolean} [approvalPresent]
 * @property {boolean} [approvalExpired]
 * @property {boolean} [approvalDigestMatches]
 *
 * @callback SafetyGuard
 * @param {SafetyGuardContext} context
 * @returns {GuardVerdict}
 */

export {};
