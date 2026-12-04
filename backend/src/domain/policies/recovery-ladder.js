/**
 * Recovery ladder — least to most invasive. Select by evidence/preconditions;
 * never blindly execute every level.
 *
 * @typedef {'RETRY_BACKOFF'|'REFRESH'|'CIRCUIT_BREAK'|'FALL_BACK'|'ROLL_BACK'|'QUARANTINE'|'ESCALATE'} LadderLevel
 *
 * @typedef {object} LadderActionSpec
 * @property {LadderLevel} level
 * @property {number} rank
 * @property {string} defaultIdempotency
 * @property {boolean} defaultReversible
 * @property {boolean} defaultRequiresApproval
 * @property {(ctx: LadderSelectionContext) => boolean} isApplicable
 * @property {(ctx: LadderSelectionContext) => object} buildDraft
 *
 * @typedef {object} LadderSelectionContext
 * @property {string} serviceId
 * @property {string|null} [causalServiceId]
 * @property {string|null} [causeType]
 * @property {string|null} [causalComponent]
 * @property {string[]} [evidenceIds]
 * @property {object|null} [blastRadius]
 * @property {string} [severity]
 * @property {boolean} [controllerOwned]
 * @property {boolean} [configRegression]
 * @property {boolean} [retryAmplification]
 * @property {boolean} [isolatedPod]
 * @property {boolean} [canaryFailure]
 * @property {boolean} [upstreamFailure]
 * @property {Record<string, unknown>} [extra]
 */

/** @type {readonly LadderLevel[]} */
export const RECOVERY_LADDER = Object.freeze([
  'RETRY_BACKOFF',
  'REFRESH',
  'CIRCUIT_BREAK',
  'FALL_BACK',
  'ROLL_BACK',
  'QUARANTINE',
  'ESCALATE',
]);

/**
 * @param {LadderLevel} level
 * @returns {number}
 */
export function ladderRank(level) {
  const idx = RECOVERY_LADDER.indexOf(level);
  return idx < 0 ? Number.MAX_SAFE_INTEGER : idx + 1;
}

/** @type {readonly LadderActionSpec[]} */
export const LADDER_SPECS = Object.freeze([
  Object.freeze({
    level: /** @type {LadderLevel} */ ('RETRY_BACKOFF'),
    rank: 1,
    defaultIdempotency: 'IDEMPOTENT',
    defaultReversible: true,
    defaultRequiresApproval: false,
    isApplicable: (ctx) => Boolean(ctx.retryAmplification || ctx.upstreamFailure),
    buildDraft: (ctx) => ({
      target: ctx.serviceId,
      arguments: { strategy: 'exponential', maxAttempts: 3 },
      expectedOutcome: 'Reduce retry storms while preserving availability',
      riskAssessment: 'LOW — transient backoff only',
      compensation: { type: 'RESTORE_DEFAULT_BACKOFF' },
    }),
  }),
  Object.freeze({
    level: /** @type {LadderLevel} */ ('REFRESH'),
    rank: 2,
    defaultIdempotency: 'IDEMPOTENT',
    defaultReversible: true,
    defaultRequiresApproval: false,
    isApplicable: (ctx) =>
      Boolean(ctx.configRegression) || ctx.causeType === 'CONFIGURATION',
    buildDraft: (ctx) => ({
      target: ctx.causalServiceId ?? ctx.serviceId,
      arguments: {
        object: ctx.causalComponent ?? 'config',
        mode: 'resync',
      },
      expectedOutcome: 'Refresh stale configuration from source of truth',
      riskAssessment: 'LOW — read/resync without mutation',
      compensation: { type: 'NOOP' },
    }),
  }),
  Object.freeze({
    level: /** @type {LadderLevel} */ ('CIRCUIT_BREAK'),
    rank: 3,
    defaultIdempotency: 'IDEMPOTENT',
    defaultReversible: true,
    defaultRequiresApproval: true,
    isApplicable: (ctx) => Boolean(ctx.upstreamFailure || ctx.retryAmplification),
    buildDraft: (ctx) => ({
      target: ctx.causalServiceId ?? ctx.serviceId,
      arguments: { openMs: 60_000, halfOpenProbes: 3 },
      expectedOutcome: 'Stop cascading failures toward unhealthy dependency',
      riskAssessment: 'MEDIUM — temporary traffic shed',
      compensation: { type: 'CLOSE_CIRCUIT' },
    }),
  }),
  Object.freeze({
    level: /** @type {LadderLevel} */ ('FALL_BACK'),
    rank: 4,
    defaultIdempotency: 'IDEMPOTENT',
    defaultReversible: true,
    defaultRequiresApproval: true,
    isApplicable: (ctx) =>
      Boolean(ctx.upstreamFailure) || ctx.causeType === 'DEPENDENCY',
    buildDraft: (ctx) => ({
      target: ctx.serviceId,
      arguments: {
        fallbackTo: 'cached-or-degraded',
        dependency: ctx.causalServiceId,
      },
      expectedOutcome: 'Serve degraded responses while dependency recovers',
      riskAssessment: 'MEDIUM — degraded correctness tradeoff',
      compensation: { type: 'DISABLE_FALLBACK' },
    }),
  }),
  Object.freeze({
    level: /** @type {LadderLevel} */ ('ROLL_BACK'),
    rank: 5,
    defaultIdempotency: 'NON_IDEMPOTENT',
    defaultReversible: true,
    defaultRequiresApproval: true,
    isApplicable: (ctx) =>
      Boolean(ctx.configRegression) ||
      ctx.causeType === 'CONFIGURATION' ||
      ctx.causeType === 'CANARY',
    buildDraft: (ctx) => ({
      target: ctx.causalServiceId ?? ctx.serviceId,
      arguments: {
        component: ctx.causalComponent,
        toRevision: 'previous_known_good',
      },
      expectedOutcome: 'Restore previous known-good configuration/revision',
      riskAssessment: 'HIGH — mutates live configuration',
      compensation: { type: 'RE_APPLY_CURRENT_REVISION' },
    }),
  }),
  Object.freeze({
    level: /** @type {LadderLevel} */ ('QUARANTINE'),
    rank: 6,
    defaultIdempotency: 'NON_IDEMPOTENT',
    defaultReversible: true,
    defaultRequiresApproval: true,
    isApplicable: (ctx) => Boolean(ctx.isolatedPod || ctx.canaryFailure),
    buildDraft: (ctx) => ({
      target: ctx.causalComponent ?? ctx.serviceId,
      arguments: {
        mode: ctx.canaryFailure ? 'canary' : 'pod',
        selector: ctx.causalComponent,
      },
      expectedOutcome: 'Isolate failing pod/canary from serving traffic',
      riskAssessment: 'HIGH — capacity reduction',
      compensation: { type: 'REJOIN_POOL' },
    }),
  }),
  Object.freeze({
    level: /** @type {LadderLevel} */ ('ESCALATE'),
    rank: 7,
    defaultIdempotency: 'IDEMPOTENT',
    defaultReversible: true,
    defaultRequiresApproval: false,
    isApplicable: (ctx) =>
      Boolean(ctx.controllerOwned) ||
      ctx.severity === 'SEV-1' ||
      ctx.causeType === 'UNKNOWN',
    buildDraft: (ctx) => ({
      target: 'oncall',
      arguments: {
        reason: ctx.controllerOwned
          ? 'controller_conflict'
          : 'requires_human_ops',
        serviceId: ctx.serviceId,
      },
      expectedOutcome: 'Hand off to human operators with evidence package',
      riskAssessment: 'NONE — no automated mutation',
      compensation: { type: 'NOOP' },
    }),
  }),
]);

/**
 * Select least-to-most invasive applicable actions (deduped by level).
 * Cap to avoid proposing the entire ladder blindly.
 *
 * @param {LadderSelectionContext} ctx
 * @param {{ maxActions?: number }} [options]
 * @returns {Array<object>}
 */
export function selectRecoveryActions(ctx, options = {}) {
  const maxActions = options.maxActions ?? 3;
  /** @type {Array<object>} */
  const selected = [];

  for (const spec of LADDER_SPECS) {
    if (!spec.isApplicable(ctx)) continue;
    const draft = spec.buildDraft(ctx);
    selected.push({
      ladder: spec.level,
      position: selected.length + 1,
      target: draft.target,
      arguments: draft.arguments,
      expectedOutcome: draft.expectedOutcome,
      idempotency: spec.defaultIdempotency,
      reversible: spec.defaultReversible,
      requiresApproval: spec.defaultRequiresApproval,
      riskAssessment: draft.riskAssessment,
      compensation: draft.compensation,
      preconditions: {
        causeType: ctx.causeType ?? null,
        evidenceIds: ctx.evidenceIds ?? [],
        severity: ctx.severity ?? null,
      },
      blastRadius: ctx.blastRadius ?? {},
      evidenceReferences: ctx.evidenceIds ?? [],
    });
    if (selected.length >= maxActions) break;
  }

  // Always ensure at least ESCALATE when nothing matched.
  if (selected.length === 0) {
    const escalate = LADDER_SPECS[LADDER_SPECS.length - 1];
    const draft = escalate.buildDraft(ctx);
    selected.push({
      ladder: escalate.level,
      position: 1,
      target: draft.target,
      arguments: draft.arguments,
      expectedOutcome: draft.expectedOutcome,
      idempotency: escalate.defaultIdempotency,
      reversible: escalate.defaultReversible,
      requiresApproval: false,
      riskAssessment: draft.riskAssessment,
      compensation: draft.compensation,
      preconditions: { reason: 'no_applicable_lower_ladder_action' },
      blastRadius: ctx.blastRadius ?? {},
      evidenceReferences: ctx.evidenceIds ?? [],
    });
  }

  return selected;
}
