import { evaluateSli } from './sli.engine.js';
import { isEdgeService } from '../value-objects/service-topology.js';
import { DomainError } from '../errors/domain-error.js';

/**
 * Pure recovery verification — uses R1 SLI arithmetic on fresh post-remediation telemetry.
 * Never declares recovery from missing observations or from command/scenario success alone.
 *
 * @typedef {object} RecoveryTarget
 * @property {number} [maxErrorRate] default 1 - objective
 * @property {number} [minSli]
 * @property {number} [maxFailedRequests]
 * @property {string} [indicator] 'EDGE_SLI'|'POD'|'CANARY'|'INTERNAL_DEPENDENCY'
 *
 * @typedef {object} RecoveryVerificationInput
 * @property {string} serviceId
 * @property {string|null} [causalServiceId]
 * @property {string|null} [causeType]
 * @property {string[]} [affectedPods]
 * @property {boolean} [executionSucceeded]
 * @property {boolean} [telemetryAvailable]
 * @property {boolean} [telemetryStale]
 * @property {import('../policies/exclusion-specifications.js').ObservationLike[]} [observations]
 * @property {number} objective
 * @property {string[]} [exclusionRules]
 * @property {string} windowStart
 * @property {string} windowEnd
 * @property {RecoveryTarget} [recoveryTarget]
 * @property {object|null} [simulatedConfigSnapshot]
 *
 * @typedef {object} RecoveryVerificationResult
 * @property {'PASSED'|'FAILED'|'INSUFFICIENT_DATA'} result
 * @property {boolean|null} causeRemoved
 * @property {boolean} symptomResolved
 * @property {boolean} recoveryVerified
 * @property {boolean} actionExecutionSuccess
 * @property {string} reason
 * @property {object} evaluation
 * @property {object[]} evidence
 * @property {string} indicator
 */

/**
 * @param {RecoveryVerificationInput} input
 * @returns {RecoveryVerificationResult}
 */
export function verifyRecovery(input) {
  if (!input?.serviceId) {
    throw new DomainError('serviceId is required', { code: 'INVALID_VERIFY_INPUT' });
  }

  const actionExecutionSuccess = Boolean(input.executionSucceeded);
  const indicator = resolveIndicator(input);
  const target = input.recoveryTarget ?? defaultTarget(input.objective);

  if (input.telemetryAvailable === false || input.telemetryStale === true) {
    return {
      result: 'INSUFFICIENT_DATA',
      causeRemoved: null,
      symptomResolved: false,
      recoveryVerified: false,
      actionExecutionSuccess,
      reason: input.telemetryStale
        ? 'Post-remediation telemetry is stale — cannot declare recovery'
        : 'Post-remediation telemetry unavailable — cannot declare recovery',
      evaluation: { indicator, coverage: 'NO_DATA' },
      evidence: [],
      indicator,
    };
  }

  const observations = input.observations ?? [];
  if (observations.length === 0) {
    return {
      result: 'INSUFFICIENT_DATA',
      causeRemoved: null,
      symptomResolved: false,
      recoveryVerified: false,
      actionExecutionSuccess,
      reason: 'No post-remediation observations — never declare recovery from missing data',
      evaluation: { indicator, coverage: 'NO_DATA' },
      evidence: [],
      indicator,
    };
  }

  const scoped = scopeObservations(observations, indicator, input);
  if (scoped.length === 0) {
    return {
      result: 'INSUFFICIENT_DATA',
      causeRemoved: null,
      symptomResolved: false,
      recoveryVerified: false,
      actionExecutionSuccess,
      reason: `No observations for indicator ${indicator}`,
      evaluation: { indicator, coverage: 'NO_DATA' },
      evidence: [],
      indicator,
    };
  }

  const evaluation = evaluateIndicator(scoped, indicator, input);
  const causeRemoved = inferCauseRemoved(input, evaluation);
  const symptomResolved = evaluateSymptomResolved(evaluation, target);
  const recoveryVerified =
    actionExecutionSuccess && causeRemoved === true && symptomResolved;

  /** @type {'PASSED'|'FAILED'|'INSUFFICIENT_DATA'} */
  let result = 'FAILED';
  let reason = 'Recovery target not met';

  if (evaluation.insufficient) {
    result = 'INSUFFICIENT_DATA';
    reason = evaluation.reason ?? 'Insufficient indicator data';
  } else if (recoveryVerified) {
    result = 'PASSED';
    reason = `Recovery verified via ${indicator}`;
  } else if (symptomResolved && causeRemoved !== true) {
    result = 'FAILED';
    reason = 'Symptom improved but cause-removed not confirmed';
  } else if (!actionExecutionSuccess) {
    result = 'FAILED';
    reason = 'Action execution did not succeed — recovery not verified';
  } else {
    result = 'FAILED';
    reason = `Symptom not resolved for ${indicator}: ${evaluation.summary ?? ''}`;
  }

  return {
    result,
    causeRemoved,
    symptomResolved,
    recoveryVerified: result === 'PASSED',
    actionExecutionSuccess,
    reason,
    evaluation: {
      indicator,
      ...evaluation,
      target,
    },
    evidence: scoped.slice(0, 50).map((o) => ({
      id: o.id ?? null,
      serviceId: o.serviceId,
      outcome: o.outcome,
      pod: o.pod ?? o.raw?.pod ?? null,
      isCanary: o.isCanary ?? false,
    })),
    indicator,
  };
}

/**
 * @param {RecoveryVerificationInput} input
 */
function resolveIndicator(input) {
  if (input.recoveryTarget?.indicator) return input.recoveryTarget.indicator;
  if (input.causeType === 'CANARY') return 'CANARY';
  if (input.causeType === 'POD' || (input.affectedPods?.length ?? 0) === 1) {
    return 'POD';
  }
  if (
    input.causeType === 'DEPENDENCY' ||
    (input.causalServiceId && input.causalServiceId !== input.serviceId)
  ) {
    return 'INTERNAL_DEPENDENCY';
  }
  return isEdgeService(input.serviceId) ? 'EDGE_SLI' : 'INTERNAL_DEPENDENCY';
}

/**
 * @param {number} objective
 * @returns {import('./recovery-verification.engine.js').RecoveryTarget}
 */
function defaultTarget(objective) {
  const maxErrorRate = Math.max(0, 1 - objective);
  return {
    maxErrorRate,
    minSli: objective,
    maxFailedRequests: undefined,
  };
}

/**
 * @param {Array<object>} observations
 * @param {string} indicator
 * @param {RecoveryVerificationInput} input
 */
function scopeObservations(observations, indicator, input) {
  if (indicator === 'POD') {
    const pods = new Set(input.affectedPods ?? []);
    return observations.filter((o) => {
      const pod = o.pod ?? o.raw?.pod;
      return pod && (pods.size === 0 || pods.has(String(pod)));
    });
  }
  if (indicator === 'CANARY') {
    return observations.filter((o) => o.isCanary === true);
  }
  if (indicator === 'INTERNAL_DEPENDENCY') {
    const causal = input.causalServiceId;
    return observations.filter(
      (o) =>
        o.serviceId === causal ||
        o.serviceId === input.serviceId ||
        o.calleeServiceId === causal ||
        o.raw?.calleeServiceId === causal,
    );
  }
  // EDGE_SLI — edge-path observations for symptomatic service
  return observations.filter(
    (o) => o.serviceId === input.serviceId && (o.onEdgePath !== false),
  );
}

/**
 * @param {Array<object>} scoped
 * @param {string} indicator
 * @param {RecoveryVerificationInput} input
 */
function evaluateIndicator(scoped, indicator, input) {
  if (indicator === 'EDGE_SLI' && isEdgeService(input.serviceId)) {
    const sli = evaluateSli({
      serviceId: input.serviceId,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      objective: input.objective,
      exclusionRules: input.exclusionRules ?? [
        'ACTIVE_CANARY',
        'MESH_LOCAL_REJECTION',
        'DUPLICATE_RETRY',
        'OFF_EDGE_PATH',
      ],
      observations: scoped,
      source: 'REQUESTS',
    });
    return {
      insufficient: sli.coverage === 'NO_DATA' || sli.eligibleCount === 0,
      reason:
        sli.eligibleCount === 0 ? 'No eligible edge observations' : undefined,
      sli: sli.sli,
      errorRate: sli.rawErrorRate,
      failureCount: sli.failureCount,
      eligibleCount: sli.eligibleCount,
      summary: `sli=${sli.sli} errorRate=${sli.rawErrorRate}`,
      sliEvaluation: sli,
    };
  }

  // Pod / canary / internal — verify affected indicator failure rate, do not invent edge SLI.
  const failures = scoped.filter((o) => isFailed(o)).length;
  const total = scoped.length;
  const errorRate = total === 0 ? null : failures / total;
  const sli = errorRate == null ? null : 1 - errorRate;
  return {
    insufficient: total === 0,
    sli,
    errorRate,
    failureCount: failures,
    eligibleCount: total,
    summary: `${indicator} failures=${failures}/${total}`,
    inventedEdgeSli: false,
  };
}

/**
 * @param {object} obs
 */
function isFailed(obs) {
  if (obs.meshRejected) return true;
  const outcome = String(obs.outcome ?? '').toUpperCase();
  return outcome === 'FAILURE' || outcome === 'ERROR' || outcome === 'FAILED';
}

/**
 * @param {RecoveryVerificationInput} input
 * @param {object} evaluation
 */
function inferCauseRemoved(input, evaluation) {
  const snap = input.simulatedConfigSnapshot;
  if (snap && typeof snap === 'object') {
    if (snap.quarantined === false || snap.quarantined === undefined) {
      if (input.causeType === 'POD' || input.causeType === 'CANARY') {
        // Quarantine cleared or healthy config present with low errors
        if ((evaluation.errorRate ?? 1) === 0) return true;
      }
    }
    if (snap.quarantined === true && (evaluation.errorRate ?? 1) > 0) {
      return false;
    }
    if (snap.revision || snap.applied) {
      return (evaluation.errorRate ?? 1) <= (input.recoveryTarget?.maxErrorRate ?? 0.001);
    }
  }
  if (evaluation.errorRate == null) return null;
  if (evaluation.errorRate === 0) return true;
  if (evaluation.errorRate > (input.recoveryTarget?.maxErrorRate ?? 0.05)) {
    return false;
  }
  return evaluation.errorRate <= (input.recoveryTarget?.maxErrorRate ?? 0.001);
}

/**
 * @param {object} evaluation
 * @param {RecoveryTarget} target
 */
function evaluateSymptomResolved(evaluation, target) {
  if (evaluation.insufficient) return false;
  if (evaluation.errorRate == null && evaluation.sli == null) return false;
  if (target.minSli != null && evaluation.sli != null) {
    if (evaluation.sli < target.minSli) return false;
  }
  if (target.maxErrorRate != null && evaluation.errorRate != null) {
    if (evaluation.errorRate > target.maxErrorRate) return false;
  }
  if (
    target.maxFailedRequests != null &&
    evaluation.failureCount != null &&
    evaluation.failureCount > target.maxFailedRequests
  ) {
    return false;
  }
  return true;
}
