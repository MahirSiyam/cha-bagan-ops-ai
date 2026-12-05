import { createPgOperatorProfileRepository } from './repositories/pg-operator-profile-repository.js';
import { createPgServiceRepository } from './repositories/pg-service-repository.js';
import { createPgSloConfigRepository } from './repositories/pg-slo-config-repository.js';
import { createPgTelemetryRepository } from './repositories/pg-telemetry-repository.js';
import { createPgEvidenceRepository } from './repositories/pg-evidence-repository.js';
import { createPgIncidentRepository } from './repositories/pg-incident-repository.js';
import { createPgAttributionRepository } from './repositories/pg-attribution-repository.js';
import { createPgRemediationRepository } from './repositories/pg-remediation-repository.js';
import { createPgApprovalRepository } from './repositories/pg-approval-repository.js';
import { createPgExecutionRepository } from './repositories/pg-execution-repository.js';
import { createPgVerificationRepository } from './repositories/pg-verification-repository.js';
import { createPgAuditStore } from './repositories/pg-audit-store.js';
import { createPgScenarioRunRepository } from './repositories/pg-scenario-run-repository.js';
import { createPgSloEvaluationRepository } from './repositories/pg-slo-evaluation-repository.js';
import { createPgAiAnalysisRepository } from './repositories/pg-ai-analysis-repository.js';
import { createPgBlastRadiusRepository } from './repositories/pg-blast-radius-repository.js';
import { createPgSafetyCheckRepository } from './repositories/pg-safety-check-repository.js';
import { createPgSafetyPolicyRepository } from './repositories/pg-safety-policy-repository.js';
import { createPgOutboxRepository } from './repositories/pg-outbox-repository.js';
import { createPgSimulatedConfigRepository } from './repositories/pg-simulated-config-repository.js';
import { createPgClosureRepository } from './repositories/pg-closure-repository.js';
import { createPgConfigObjectRepository } from './repositories/pg-config-object-repository.js';
import { createPgTelemetryPollStateRepository } from './repositories/pg-telemetry-poll-state-repository.js';
import { createPgIncidentDetectionRepository } from './repositories/pg-incident-detection-repository.js';
import { createPgTelemetryHealthRepository } from './repositories/pg-telemetry-health-repository.js';
import { createPgSloAlertRepository } from './repositories/pg-slo-alert-repository.js';
import { createPgEvidenceInvestigationRepository } from './repositories/pg-evidence-investigation-repository.js';

/**
 * @param {import('./sql.js').PgExecutor} executor
 * @returns {import('../../application/ports/out/unit-of-work.js').UnitOfWorkContext & {
 *   scenarioRuns: import('../../application/ports/out/scenario-run-repository.js').ScenarioRunRepository,
 *   sloEvaluations: import('../../application/ports/out/slo-evaluation-repository.js').SloEvaluationRepository,
 *   aiAnalysis: import('../../application/ports/out/ai-analysis-repository.js').AiAnalysisRepository,
 *   blastRadius: import('../../application/ports/out/blast-radius-repository.js').BlastRadiusRepository,
 *   safetyChecks: import('../../application/ports/out/safety-check-repository.js').SafetyCheckRepository,
 *   safetyPolicies: import('../../application/ports/out/safety-policy-repository.js').SafetyPolicyRepository,
 *   outbox: import('../../application/ports/out/outbox-repository.js').OutboxRepository,
 *   simulatedConfig: import('../../application/ports/out/simulated-config-repository.js').SimulatedConfigRepository,
 *   closures: import('../../application/ports/out/closure-repository.js').ClosureRepository,
 * }}
 */
export function createRepositories(executor) {
  return {
    operators: createPgOperatorProfileRepository(executor),
    services: createPgServiceRepository(executor),
    sloConfigs: createPgSloConfigRepository(executor),
    telemetry: createPgTelemetryRepository(executor),
    evidence: createPgEvidenceRepository(executor),
    incidents: createPgIncidentRepository(executor),
    attributions: createPgAttributionRepository(executor),
    aiAnalysis: createPgAiAnalysisRepository(executor),
    blastRadius: createPgBlastRadiusRepository(executor),
    remediation: createPgRemediationRepository(executor),
    approvals: createPgApprovalRepository(executor),
    safetyChecks: createPgSafetyCheckRepository(executor),
    safetyPolicies: createPgSafetyPolicyRepository(executor),
    executions: createPgExecutionRepository(executor),
    verifications: createPgVerificationRepository(executor),
    closures: createPgClosureRepository(executor),
    audit: createPgAuditStore(executor),
    scenarioRuns: createPgScenarioRunRepository(executor),
    sloEvaluations: createPgSloEvaluationRepository(executor),
    outbox: createPgOutboxRepository(executor),
    simulatedConfig: createPgSimulatedConfigRepository(executor),
    configObjects: createPgConfigObjectRepository(executor),
    pollState: createPgTelemetryPollStateRepository(executor),
    incidentDetections: createPgIncidentDetectionRepository(executor),
    telemetryHealth: createPgTelemetryHealthRepository(executor),
    sloAlerts: createPgSloAlertRepository(executor),
    evidenceInvestigations: createPgEvidenceInvestigationRepository(executor),
  };
}
