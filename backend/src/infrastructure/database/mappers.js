/**
 * Row → application object mappers (ACL for database shapes).
 */

/** @param {Record<string, unknown>} row */
export function mapOperator(row) {
  return {
    userId: String(row.user_id),
    displayName: String(row.display_name),
    role: /** @type {import('../../domain/value-objects/operator-role.js').OperatorRole} */ (
      row.role
    ),
    teamId: row.team_id == null ? null : String(row.team_id),
    active: Boolean(row.active),
    createdAt: new Date(/** @type {string|Date} */ (row.created_at)).toISOString(),
  };
}

/** @param {Record<string, unknown>} row */
export function mapService(row) {
  return {
    id: String(row.id),
    name: String(row.name),
    teamId: String(row.team_id),
    onEdgePath: Boolean(row.on_edge_path),
    description: row.description == null ? null : String(row.description),
    active: Boolean(row.active),
  };
}

/** @param {Record<string, unknown>} row */
export function mapSloConfig(row) {
  return {
    id: String(row.id),
    serviceId: String(row.service_id),
    version: Number(row.version),
    objective: Number(row.objective),
    windowDays: Number(row.window_days),
    exclusionRules: Array.isArray(row.exclusion_rules) ? row.exclusion_rules : [],
    active: Boolean(row.active),
    createdAt: new Date(/** @type {string|Date} */ (row.created_at)).toISOString(),
    createdBy: row.created_by == null ? null : String(row.created_by),
  };
}

/** @param {Record<string, unknown>} row */
export function mapBurnTier(row) {
  return {
    tier: Number(row.tier),
    longSeconds: Number(row.long_seconds),
    shortSeconds: Number(row.short_seconds),
    threshold: Number(row.threshold),
  };
}

/** @param {Record<string, unknown>} row */
export function mapObservation(row) {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    observationKey: String(row.observation_key),
    requestKey: row.request_key == null ? null : String(row.request_key),
    observedAt: new Date(/** @type {string|Date} */ (row.observed_at)).toISOString(),
    serviceId: String(row.service_id),
    route: String(row.route),
    outcome: String(row.outcome),
    statusCode: row.status_code == null ? null : Number(row.status_code),
    attemptNumber: Number(row.attempt_number),
    isCanary: Boolean(row.is_canary),
    meshRejected: Boolean(row.mesh_rejected),
    onEdgePath: Boolean(row.on_edge_path),
    latencyMs: row.latency_ms == null ? null : Number(row.latency_ms),
    traceId: row.trace_id == null ? null : String(row.trace_id),
    raw: /** @type {Record<string, unknown>} */ (row.raw ?? {}),
  };
}

/** @param {Record<string, unknown>} row */
export function mapEvidence(row) {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    kind: String(row.kind),
    source: String(row.source),
    sourceKey: String(row.source_key),
    serviceId: row.service_id == null ? null : String(row.service_id),
    observedAt: new Date(/** @type {string|Date} */ (row.observed_at)).toISOString(),
    windowStart: row.window_start
      ? new Date(/** @type {string|Date} */ (row.window_start)).toISOString()
      : null,
    windowEnd: row.window_end
      ? new Date(/** @type {string|Date} */ (row.window_end)).toISOString()
      : null,
    traceId: row.trace_id == null ? null : String(row.trace_id),
    spanId: row.span_id == null ? null : String(row.span_id),
    requestKey: row.request_key == null ? null : String(row.request_key),
    queryLocator: /** @type {Record<string, unknown>} */ (row.query_locator ?? {}),
    payload: /** @type {Record<string, unknown>} */ (row.payload ?? {}),
    contentDigest: row.content_digest == null ? null : String(row.content_digest),
    createdAt: new Date(/** @type {string|Date} */ (row.created_at)).toISOString(),
  };
}

/** @param {Record<string, unknown>} row */
export function mapIncident(row) {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    serviceId: String(row.service_id),
    summary: String(row.summary),
    fingerprint: String(row.fingerprint),
    category: String(row.category),
    severity: String(row.severity),
    severityReason: String(row.severity_reason),
    status: String(row.status),
    decisionStatus: String(row.decision_status),
    recurrenceOf: row.recurrence_of == null ? null : String(row.recurrence_of),
    detectedAt: new Date(/** @type {string|Date} */ (row.detected_at)).toISOString(),
    updatedAt: new Date(/** @type {string|Date} */ (row.updated_at)).toISOString(),
    statusEnteredAt: new Date(/** @type {string|Date} */ (row.status_entered_at)).toISOString(),
    version: Number(row.version),
  };
}

/** @param {Record<string, unknown>} row */
export function mapAttribution(row) {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    incidentId: String(row.incident_id),
    analysisId: row.analysis_id == null ? null : String(row.analysis_id),
    revisionId: row.revision_id == null ? null : String(row.revision_id),
    causeType: String(row.cause_type),
    status: String(row.status),
    causalServiceId: row.causal_service_id == null ? null : String(row.causal_service_id),
    causalComponent: row.causal_component == null ? null : String(row.causal_component),
    explanation: String(row.explanation),
    ruledOut: row.ruled_out ?? [],
    missingEvidence: row.missing_evidence ?? [],
    reviewerId: row.reviewer_id == null ? null : String(row.reviewer_id),
    reviewedAt: row.reviewed_at
      ? new Date(/** @type {string|Date} */ (row.reviewed_at)).toISOString()
      : null,
    reviewNote: row.review_note == null ? null : String(row.review_note),
    createdAt: new Date(/** @type {string|Date} */ (row.created_at)).toISOString(),
  };
}

/** @param {Record<string, unknown>} row */
export function mapRemediationPlan(row) {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    version: Number(row.version),
    status: String(row.status),
    summary: String(row.summary),
    createdAt: new Date(/** @type {string|Date} */ (row.created_at)).toISOString(),
  };
}

/** @param {Record<string, unknown>} row */
export function mapRemediationAction(row) {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    planId: String(row.plan_id),
    position: Number(row.position),
    ladder: String(row.ladder),
    targetObjectId: row.target_object_id == null ? null : String(row.target_object_id),
    target: String(row.target),
    arguments: /** @type {Record<string, unknown>} */ (row.arguments ?? {}),
    actionDigest: String(row.action_digest),
    idempotency: String(row.idempotency),
    reversible: Boolean(row.reversible),
    blastRadius: row.blast_radius ?? {},
    preconditions: row.preconditions ?? {},
    compensation: row.compensation ?? null,
    expectedOutcome: String(row.expected_outcome),
    createdAt: new Date(/** @type {string|Date} */ (row.created_at)).toISOString(),
  };
}

/** @param {Record<string, unknown>} row */
export function mapApproval(row) {
  return {
    id: String(row.id),
    actionId: String(row.action_id),
    actionDigest: String(row.action_digest),
    decision: /** @type {'APPROVED'|'REJECTED'|'REVOKED'} */ (row.decision),
    reviewerId: String(row.reviewer_id),
    rationale: String(row.rationale),
    decidedAt: new Date(/** @type {string|Date} */ (row.decided_at)).toISOString(),
    expiresAt: row.expires_at
      ? new Date(/** @type {string|Date} */ (row.expires_at)).toISOString()
      : null,
  };
}

/** @param {Record<string, unknown>} row */
export function mapExecution(row) {
  return {
    id: String(row.id),
    incidentId: String(row.incident_id),
    actionId: String(row.action_id),
    idempotencyKey: String(row.idempotency_key),
    actionDigest: String(row.action_digest),
    status: String(row.status),
    actorId: row.actor_id == null ? null : String(row.actor_id),
    actorLabel: String(row.actor_label),
    safetyCheckId: String(row.safety_check_id),
    approvalId: row.approval_id == null ? null : String(row.approval_id),
    beforeState: row.before_state ?? null,
    afterState: row.after_state ?? null,
    outcome: row.outcome ?? null,
    startedAt: row.started_at
      ? new Date(/** @type {string|Date} */ (row.started_at)).toISOString()
      : null,
    completedAt: row.completed_at
      ? new Date(/** @type {string|Date} */ (row.completed_at)).toISOString()
      : null,
    createdAt: new Date(/** @type {string|Date} */ (row.created_at)).toISOString(),
  };
}

/** @param {Record<string, unknown>} row */
export function mapVerification(row) {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    incidentId: String(row.incident_id),
    executionId: row.execution_id == null ? null : String(row.execution_id),
    evaluationId: row.evaluation_id == null ? null : String(row.evaluation_id),
    causeRemoved: row.cause_removed == null ? null : Boolean(row.cause_removed),
    symptomResolved: Boolean(row.symptom_resolved),
    result: /** @type {'PASSED'|'FAILED'|'INSUFFICIENT_DATA'} */ (row.result),
    reason: String(row.reason),
    evidence: row.evidence ?? [],
    verifiedAt: new Date(/** @type {string|Date} */ (row.verified_at)).toISOString(),
  };
}

/** @param {Record<string, unknown>} row */
export function mapAudit(row) {
  return {
    id: row.id,
    incidentId: row.incident_id == null ? null : String(row.incident_id),
    eventType: String(row.event_type),
    actorId: row.actor_id == null ? null : String(row.actor_id),
    actorLabel: String(row.actor_label),
    entityType: String(row.entity_type),
    entityId: String(row.entity_id),
    note: String(row.note),
    beforeState: row.before_state ?? null,
    afterState: row.after_state ?? null,
    occurredAt: new Date(/** @type {string|Date} */ (row.occurred_at)).toISOString(),
  };
}
