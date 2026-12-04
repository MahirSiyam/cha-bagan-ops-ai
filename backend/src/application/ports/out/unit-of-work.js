/**
 * Output port: transactional boundary for related repository writes.
 *
 * @typedef {object} UnitOfWorkContext
 * @property {import('./operator-profile-repository.js').OperatorProfileRepository} operators
 * @property {import('./service-repository.js').ServiceRepository} services
 * @property {import('./slo-config-repository.js').SloConfigRepository} sloConfigs
 * @property {import('./telemetry-repository.js').TelemetryRepository} telemetry
 * @property {import('./evidence-repository.js').EvidenceRepository} evidence
 * @property {import('./incident-repository.js').IncidentRepository} incidents
 * @property {import('./attribution-repository.js').AttributionRepository} attributions
 * @property {import('./remediation-repository.js').RemediationRepository} remediation
 * @property {import('./approval-repository.js').ApprovalRepository} approvals
 * @property {import('./execution-repository.js').ExecutionRepository} executions
 * @property {import('./verification-repository.js').VerificationRepository} verifications
 * @property {import('./closure-repository.js').ClosureRepository} [closures]
 * @property {import('./audit-store.js').AuditStore} audit
 * @property {import('./scenario-run-repository.js').ScenarioRunRepository} [scenarioRuns]
 * @property {import('./outbox-repository.js').OutboxRepository} [outbox]
 * @property {import('./safety-check-repository.js').SafetyCheckRepository} [safetyChecks]
 * @property {import('./safety-policy-repository.js').SafetyPolicyRepository} [safetyPolicies]
 * @property {import('./simulated-config-repository.js').SimulatedConfigRepository} [simulatedConfig]
 * @property {import('./blast-radius-repository.js').BlastRadiusRepository} [blastRadius]
 * @property {import('./ai-analysis-repository.js').AiAnalysisRepository} [aiAnalysis]
 *
 * @callback UnitOfWorkWork
 * @param {UnitOfWorkContext} ctx
 * @returns {Promise<unknown>}
 *
 * @typedef {object} UnitOfWork
 * @property {(work: UnitOfWorkWork) => Promise<unknown>} run
 */

export {};
