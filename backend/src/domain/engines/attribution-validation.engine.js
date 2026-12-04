import { DomainError } from '../errors/domain-error.js';
import { isErrorCategory } from '../value-objects/error-category.js';
import {
  areConfusableFxServices,
  canonicalServiceIdentity,
  isDeclaredUpstream,
  isKnownService,
  isMeshTrafficMechanism,
} from '../policies/mesh-semantics.js';

/**
 * Semantic validation of model attribution output against the evidence bundle.
 * Zod only checks structure; this engine proves factual consistency.
 *
 * @typedef {object} CandidateAttribution
 * @property {string} incident_id
 * @property {string} category
 * @property {'ATTRIBUTED'|'NEEDS_REVIEW'} attribution_status
 * @property {string} summary
 * @property {object|null} [cause]
 * @property {string[]} evidence_ids
 * @property {Array<object>} ruled_out_alternatives
 * @property {string[]} missing_evidence
 * @property {'LOW'|'MEDIUM'|'HIGH'} uncertainty
 * @property {string} [mechanism]
 *
 * @typedef {object} ValidationContext
 * @property {string} incidentId
 * @property {string} symptomaticServiceId
 * @property {import('./evidence-correlation.engine.js').EvidenceBundle} bundle
 * @property {Set<string>|string[]} knownEvidenceIds
 * @property {Map<string, object>|Record<string, object>} [revisionsById]
 *
 * @typedef {object} ValidationResult
 * @property {boolean} ok
 * @property {'ATTRIBUTED'|'NEEDS_REVIEW'} attributionStatus
 * @property {CandidateAttribution} candidate
 * @property {string[]} errors
 * @property {string[]} missingEvidence
 */

/**
 * @param {CandidateAttribution} candidate
 * @param {ValidationContext} context
 * @returns {ValidationResult}
 */
export function validateAttribution(candidate, context) {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const missingEvidence = [...(candidate.missing_evidence ?? [])];

  if (!candidate || typeof candidate !== 'object') {
    throw new DomainError('Attribution candidate missing', {
      code: 'INVALID_ATTRIBUTION',
    });
  }

  // Preserve original input for NEEDS_REVIEW paths.
  const preserved = structuredCloneSafe(candidate);

  if (candidate.incident_id !== context.incidentId) {
    errors.push(
      `incident_id mismatch: model=${candidate.incident_id} expected=${context.incidentId}`,
    );
  }

  if (!isErrorCategory(candidate.category)) {
    errors.push(`Unknown category: ${candidate.category}`);
  }

  const knownIds = new Set(
    Array.isArray(context.knownEvidenceIds)
      ? context.knownEvidenceIds
      : [...context.knownEvidenceIds],
  );
  for (const id of context.bundle.matchedEvidenceIds ?? []) {
    knownIds.add(id);
  }

  const evidenceIds = candidate.evidence_ids ?? [];
  for (const id of evidenceIds) {
    if (!knownIds.has(id)) {
      errors.push(`Hallucinated evidence reference: ${id}`);
      missingEvidence.push(`evidence:${id}`);
    }
  }

  if (candidate.attribution_status === 'ATTRIBUTED') {
    if (!Array.isArray(evidenceIds) || evidenceIds.length === 0) {
      errors.push('ATTRIBUTED results require non-empty evidence_ids');
    }
    if (
      !Array.isArray(candidate.ruled_out_alternatives) ||
      candidate.ruled_out_alternatives.length === 0
    ) {
      errors.push('ATTRIBUTED results require at least one ruled-out alternative');
    }
  }

  const cause = candidate.cause;
  if (candidate.attribution_status === 'ATTRIBUTED' && cause) {
    validateCauseSemantics(cause, candidate, context, errors, missingEvidence);
  } else if (candidate.attribution_status === 'ATTRIBUTED' && !cause) {
    errors.push('ATTRIBUTED results require a cause object');
  }

  if (candidate.mechanism && isMeshTrafficMechanism(candidate.mechanism)) {
    if (candidate.category !== 'MESH_TRAFFIC_EVENT') {
      errors.push('Mesh traffic mechanisms must use MESH_TRAFFIC_EVENT category');
    }
  }

  // USER_ERROR must not force infrastructure incident creation — flag for use case.
  if (candidate.category === 'USER_ERROR' && candidate.attribution_status === 'ATTRIBUTED') {
    // Valid attribution for explanation; caller must not open infra remediation.
  }

  const ok = errors.length === 0 && candidate.attribution_status === 'ATTRIBUTED';
  return {
    ok,
    attributionStatus: ok ? 'ATTRIBUTED' : 'NEEDS_REVIEW',
    candidate: preserved,
    errors,
    missingEvidence: [...new Set(missingEvidence)],
  };
}

/**
 * @param {object} cause
 * @param {CandidateAttribution} candidate
 * @param {ValidationContext} context
 * @param {string[]} errors
 * @param {string[]} missingEvidence
 */
function validateCauseSemantics(cause, candidate, context, errors, missingEvidence) {
  const affected = cause.affected_service
    ? canonicalServiceIdentity(String(cause.affected_service))
    : null;
  const causal = cause.causal_service
    ? canonicalServiceIdentity(String(cause.causal_service))
    : null;

  if (!affected || !isKnownService(affected)) {
    errors.push(`Unknown affected_service: ${cause.affected_service}`);
  } else if (affected !== context.symptomaticServiceId) {
    errors.push(
      `affected_service ${affected} does not match symptomatic service ${context.symptomaticServiceId}`,
    );
  }

  if (!causal || !isKnownService(causal)) {
    errors.push(`Unknown causal_service: ${cause.causal_service}`);
  }

  if (affected && causal && areConfusableFxServices(affected, causal)) {
    errors.push(
      'Refused fx-rates-service / fx-rates-cache confusion in causal attribution',
    );
  }

  // Do not confuse the caller reporting an error with an unconstrained upstream.
  if (
    affected &&
    causal &&
    affected !== causal &&
    !isDeclaredUpstream(affected, causal) &&
    !isDeclaredUpstream(causal, affected)
  ) {
    // Allow same-service and declared topology; otherwise require explicit dependency evidence.
    const depEvidence = (candidate.evidence_ids ?? []).some((id) => {
      const item = findEvidence(context.bundle, id);
      return item && ['TRACE', 'METRIC', 'CONFIG_REVISION'].includes(item.kind);
    });
    if (!depEvidence) {
      errors.push(
        `Causal link ${affected}→${causal} lacks topology edge or supporting dependency evidence`,
      );
      missingEvidence.push('dependency_topology_or_trace');
    }
  }

  const isConfig =
    cause.object_kind ||
    cause.field ||
    cause.commit_sha ||
    cause.previous_value !== undefined ||
    cause.current_value !== undefined;

  if (isConfig) {
    requireConfigFields(cause, candidate, context, errors, missingEvidence);
  }
}

/**
 * Configuration-related attribution required fields.
 * @param {object} cause
 * @param {CandidateAttribution} candidate
 * @param {ValidationContext} context
 * @param {string[]} errors
 * @param {string[]} missingEvidence
 */
function requireConfigFields(cause, candidate, context, errors, missingEvidence) {
  const required = [
    ['affected_service', cause.affected_service],
    ['causal_service', cause.causal_service],
    ['object_kind', cause.object_kind],
    ['object_name', cause.object_name],
    ['field', cause.field],
    ['previous_value', cause.previous_value],
    ['current_value', cause.current_value],
    ['commit_sha', cause.commit_sha],
  ];

  for (const [name, value] of required) {
    if (value === undefined || value === null || value === '') {
      errors.push(`Configuration attribution missing ${name}`);
      missingEvidence.push(`config:${name}`);
    }
  }

  // revision reference / author / timestamp
  if (!cause.revision_id && !cause.revision_ref && !cause.commit_sha) {
    errors.push('Configuration attribution missing revision reference');
    missingEvidence.push('config:revision_ref');
  }
  if (!cause.author && !cause.author_id) {
    errors.push('Configuration attribution missing author');
    missingEvidence.push('config:author');
  }
  if (!cause.change_timestamp && !cause.committed_at) {
    errors.push('Configuration attribution missing change timestamp');
    missingEvidence.push('config:change_timestamp');
  }

  // Metric / log / trace evidence IDs must be present for config attribution.
  const metricIds = collectKindIds(context.bundle, 'METRIC');
  const logIds = collectKindIds(context.bundle, 'LOG');
  const traceIds = collectKindIds(context.bundle, 'TRACE');
  const cited = new Set(candidate.evidence_ids ?? []);

  if (![...metricIds].some((id) => cited.has(id))) {
    errors.push('Configuration attribution requires metric evidence IDs');
    missingEvidence.push('evidence:metric');
  }
  if (![...logIds].some((id) => cited.has(id))) {
    errors.push('Configuration attribution requires log evidence IDs');
    missingEvidence.push('evidence:log');
  }
  if (![...traceIds].some((id) => cited.has(id))) {
    errors.push('Configuration attribution requires trace evidence IDs');
    missingEvidence.push('evidence:trace');
  }

  // Verify field values against stored revision when available.
  const revisions =
    context.revisionsById instanceof Map
      ? context.revisionsById
      : new Map(Object.entries(context.revisionsById ?? {}));

  const revisionKey = cause.revision_id || cause.commit_sha;
  if (revisionKey && revisions.has(String(revisionKey))) {
    const revision = revisions.get(String(revisionKey));
    const payload = revision?.payload ?? revision ?? {};
    const fieldPath = cause.field;
    if (fieldPath && payload.diff && typeof payload.diff === 'object') {
      const fieldDiff = payload.diff[fieldPath] ?? payload.diff[String(fieldPath)];
      if (fieldDiff) {
        if (
          fieldDiff.previous !== undefined &&
          !valuesEqual(fieldDiff.previous, cause.previous_value)
        ) {
          errors.push(
            `previous_value ${JSON.stringify(cause.previous_value)} does not match revision`,
          );
        }
        if (
          fieldDiff.current !== undefined &&
          !valuesEqual(fieldDiff.current, cause.current_value)
        ) {
          errors.push(
            `current_value ${JSON.stringify(cause.current_value)} does not match revision`,
          );
        }
      }
    }
    if (payload.commitSha && cause.commit_sha && payload.commitSha !== cause.commit_sha) {
      errors.push('commit_sha does not match stored revision');
    }
  } else if (cause.commit_sha) {
    // Look up by commit among config revisions in bundle.
    const match = context.bundle.configRevisions.find((item) => {
      const p = item.payload ?? {};
      return p.commitSha === cause.commit_sha || p.commit_sha === cause.commit_sha;
    });
    if (!match) {
      errors.push(`No stored configuration revision for commit ${cause.commit_sha}`);
      missingEvidence.push(`config:commit:${cause.commit_sha}`);
    } else {
      const p = match.payload ?? {};
      const fieldPath = cause.field;
      const diff = p.diff ?? p.changes ?? null;
      if (diff && fieldPath && diff[fieldPath]) {
        const fieldDiff = diff[fieldPath];
        if (
          fieldDiff.previous !== undefined &&
          !valuesEqual(fieldDiff.previous, cause.previous_value)
        ) {
          errors.push('previous_value does not match stored configuration revision');
        }
        if (
          fieldDiff.current !== undefined &&
          !valuesEqual(fieldDiff.current, cause.current_value)
        ) {
          errors.push('current_value does not match stored configuration revision');
        }
      }
    }
  }
}

/**
 * @param {import('./evidence-correlation.engine.js').EvidenceBundle} bundle
 * @param {string} id
 */
function findEvidence(bundle, id) {
  const all = [
    ...bundle.metrics,
    ...bundle.logs,
    ...bundle.traces,
    ...bundle.configRevisions,
    ...bundle.controllerStates,
    ...bundle.other,
  ];
  return all.find((item) => item.id === id) ?? null;
}

/**
 * @param {import('./evidence-correlation.engine.js').EvidenceBundle} bundle
 * @param {string} kind
 */
function collectKindIds(bundle, kind) {
  if (kind === 'METRIC') return bundle.metrics.map((e) => e.id);
  if (kind === 'LOG') return bundle.logs.map((e) => e.id);
  if (kind === 'TRACE') return bundle.traces.map((e) => e.id);
  return [];
}

/**
 * @param {unknown} a
 * @param {unknown} b
 */
function valuesEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * @template T
 * @param {T} value
 * @returns {T}
 */
function structuredCloneSafe(value) {
  return JSON.parse(JSON.stringify(value));
}
