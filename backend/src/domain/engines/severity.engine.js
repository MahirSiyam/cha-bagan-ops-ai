import { DomainError } from '../errors/domain-error.js';

/**
 * Challenge severity labels — never assigned solely from error volume or LLM opinion.
 *
 * SEV-1: User-visible failures crossing the applicable multi-window burn threshold.
 * SEV-2: Degradation confined to a subset, canary, route, pod or internal dependency.
 * SEV-3: Configuration or health anomaly without measured user-visible impact.
 * UNATTRIBUTED: Insufficient evidence for specific attribution.
 *
 * Impact information is preserved even when attribution is unavailable.
 *
 * @typedef {'SEV-1'|'SEV-2'|'SEV-3'|'UNATTRIBUTED'} SeverityLabel
 *
 * @typedef {object} SeverityEngineInput
 * @property {import('./blast-radius.engine.js').BlastRadiusEngineResult} blastRadius
 * @property {{ anyFired?: boolean, tiers?: Array<{ tier: number, decision: string }> }|null} [burnEvaluation]
 * @property {{ status?: string|null, causeType?: string|null, causalServiceId?: string|null }|null} [attribution]
 * @property {boolean} [hasConfigAnomaly]
 * @property {boolean} [hasHealthAnomaly]
 *
 * @typedef {object} SeverityEngineResult
 * @property {SeverityLabel} severity
 * @property {string} severityReason
 * @property {object} impact
 * @property {boolean} attributionAvailable
 * @property {object} basis
 */

/**
 * @param {SeverityEngineInput} input
 * @returns {SeverityEngineResult}
 */
export function determineSeverity(input) {
  if (!input?.blastRadius) {
    throw new DomainError('blastRadius assessment is required', {
      code: 'INVALID_SEVERITY_INPUT',
    });
  }

  const blast = input.blastRadius;
  const attribution = input.attribution ?? {
    status: null,
    causeType: null,
    causalServiceId: blast.causalServiceId,
  };

  const attributionAvailable = isAttributionAvailable(attribution);
  const burnFired = Boolean(input.burnEvaluation?.anyFired);
  const userVisibleImpact =
    (blast.userFailedRequests ?? 0) > 0 ||
    (blast.userVisibleErrorRate != null && blast.userVisibleErrorRate > 0);

  const confined = isConfinedDegradation(blast);
  const configOrHealthOnly =
    !userVisibleImpact &&
    (Boolean(input.hasConfigAnomaly) ||
      Boolean(input.hasHealthAnomaly) ||
      attribution?.causeType === 'CONFIGURATION');

  /** @type {SeverityLabel} */
  let severity;
  /** @type {string} */
  let severityReason;

  // Order: SEV-1 (burn + UV) → UNATTRIBUTED (no attribution, impact preserved) →
  // SEV-2 (confined / attributed UV without burn) → SEV-3 → UNATTRIBUTED.
  // Never use raw error volume alone for SEV-1.
  if (userVisibleImpact && burnFired) {
    severity = 'SEV-1';
    severityReason =
      'User-visible failures cross an applicable multi-window burn threshold';
  } else if (userVisibleImpact && !attributionAvailable) {
    severity = 'UNATTRIBUTED';
    severityReason =
      'User-visible impact measured but insufficient evidence for specific attribution; impact preserved';
  } else if (userVisibleImpact && confined) {
    severity = 'SEV-2';
    severityReason = confinedReason(blast);
  } else if (userVisibleImpact && attributionAvailable && !burnFired) {
    severity = 'SEV-2';
    severityReason =
      'User-visible degradation with attribution but no multi-window burn threshold crossed';
  } else if (configOrHealthOnly) {
    severity = 'SEV-3';
    severityReason =
      'Configuration or health anomaly without measured user-visible impact';
  } else if (!attributionAvailable) {
    severity = 'UNATTRIBUTED';
    severityReason = 'Insufficient evidence for specific attribution';
  } else {
    severity = 'SEV-3';
    severityReason =
      'Attributed anomaly without measured user-visible impact or burn threshold breach';
  }

  return {
    severity,
    severityReason,
    impact: {
      userFailedRequests: blast.userFailedRequests,
      failedAttempts: blast.failedAttempts,
      internalErrorRate: blast.internalErrorRate,
      userVisibleErrorRate: blast.userVisibleErrorRate,
      loadAmplification: blast.amplification?.loadAmplification ?? null,
      attemptsPerFailedRequest:
        blast.amplification?.attemptsPerFailedRequest ?? null,
      originalRequests: blast.amplification?.originalRequests ?? null,
      retryAttempts: blast.amplification?.retryAttempts ?? null,
      totalAttempts: blast.amplification?.totalAttempts ?? null,
      affectedServices: blast.affectedServices,
      affectedRoutes: blast.affectedRoutes,
      affectedPods: blast.affectedPods,
      affectedJourneys: blast.affectedJourneys,
      owningTeams: blast.owningTeams,
    },
    attributionAvailable,
    basis: {
      burnFired,
      burnTiers: input.burnEvaluation?.tiers ?? [],
      confined,
      configOrHealthOnly,
      attributionStatus: attribution?.status ?? null,
      causeType: attribution?.causeType ?? null,
      note: 'Severity is never assigned solely from error volume or LLM opinion',
    },
  };
}

/**
 * @param {object|null|undefined} attribution
 */
function isAttributionAvailable(attribution) {
  if (!attribution) return false;
  const status = String(attribution.status ?? '').toUpperCase();
  if (status === 'PROPOSED' || status === 'CONFIRMED' || status === 'ATTRIBUTED') {
    return Boolean(attribution.causalServiceId || attribution.causeType);
  }
  return Boolean(attribution.causalServiceId && attribution.causeType);
}

/**
 * @param {import('./blast-radius.engine.js').BlastRadiusEngineResult} blast
 */
function isConfinedDegradation(blast) {
  if ((blast.affectedPods?.length ?? 0) === 1) return true;
  if ((blast.affectedRoutes?.length ?? 0) === 1 && (blast.affectedServices?.length ?? 0) <= 2) {
    return true;
  }
  // Canary: journeys/routes tagged or single canary pod pattern in reason.
  if (blast.reason?.includes('isolated_pod=')) return true;
  if (
    blast.causalServiceId &&
    !blast.symptomaticServices.includes(blast.causalServiceId) &&
    blast.affectedServices.length <= 2
  ) {
    // Internal dependency failure affecting edge symptomatically.
    return true;
  }
  if ((blast.affectedServices?.length ?? 0) <= 1) return true;
  return false;
}

/**
 * @param {import('./blast-radius.engine.js').BlastRadiusEngineResult} blast
 */
function confinedReason(blast) {
  if ((blast.affectedPods?.length ?? 0) === 1) {
    return `Degradation confined to pod ${blast.affectedPods[0]}`;
  }
  if ((blast.affectedRoutes?.length ?? 0) === 1) {
    return `Degradation confined to route ${blast.affectedRoutes[0]}`;
  }
  if (
    blast.causalServiceId &&
    !blast.symptomaticServices.includes(blast.causalServiceId)
  ) {
    return `Degradation confined to internal dependency ${blast.causalServiceId}`;
  }
  return 'Degradation confined to a subset of services, routes or pods';
}
