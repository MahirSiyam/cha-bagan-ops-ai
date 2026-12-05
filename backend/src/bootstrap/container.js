import os from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { loadEnv } from '../config/env.js';
import { createSystemClockAdapter } from '../infrastructure/clock/system-clock.adapter.js';
import { createSimulatedClockAdapter } from '../infrastructure/clock/simulated-clock.adapter.js';
import {
  checkDatabase,
  createPgPool,
} from '../infrastructure/database/pg-pool.js';
import { createRepositories } from '../infrastructure/database/create-repositories.js';
import { createPgUnitOfWork } from '../infrastructure/database/pg-unit-of-work.js';
import { createInMemoryIncidentRepository } from '../infrastructure/database/in-memory-incident-repository.js';
import { createInMemoryUnitOfWork } from '../infrastructure/database/in-memory-unit-of-work.js';
import { createInMemoryAuditStore } from '../infrastructure/audit/in-memory-audit-store.js';
import { createInMemoryOperatorProfileRepository } from '../infrastructure/database/in-memory-operator-profile-repository.js';
import { createInMemoryTelemetryRepository } from '../infrastructure/database/in-memory-telemetry-repository.js';
import { createInMemoryEvidenceRepository } from '../infrastructure/database/in-memory-evidence-repository.js';
import { createInMemoryScenarioRunRepository } from '../infrastructure/database/in-memory-scenario-run-repository.js';
import { createInMemorySloEvaluationRepository } from '../infrastructure/database/in-memory-slo-evaluation-repository.js';
import { createInMemorySloConfigRepository } from '../infrastructure/database/in-memory-slo-config-repository.js';
import {
  defaultFixturesRoot,
  selectTelemetryAdapters,
} from '../infrastructure/telemetry/select-telemetry-adapters.js';
import {
  loadCompactFixture,
  locateOfficialFixture,
} from '../infrastructure/telemetry/fixture-compact-json.js';
import { createGitChangeAdapter } from '../infrastructure/change-events/git-change.adapter.js';
import { createAuditChangeAdapter } from '../infrastructure/change-events/audit-change.adapter.js';
import { createPgConfigChangeAdapter } from '../infrastructure/change-events/pg-config-change.adapter.js';
import { createDeploymentChangeAdapter } from '../infrastructure/change-events/deployment-change.adapter.js';
import { createCompositeChangeAdapter } from '../infrastructure/change-events/composite-change.adapter.js';
import { createReasoning } from '../infrastructure/reasoning/create-reasoning.js';
import { createSimulatedClusterAdapter } from '../infrastructure/remediation/simulated-cluster.adapter.js';
import { createStubNotification } from '../infrastructure/notifications/stub-notification.js';
import { createInMemoryAttributionRepository } from '../infrastructure/database/in-memory-attribution-repository.js';
import { createInMemoryAiAnalysisRepository } from '../infrastructure/database/in-memory-ai-analysis-repository.js';
import { createInMemoryBlastRadiusRepository } from '../infrastructure/database/in-memory-blast-radius-repository.js';
import { createInMemoryRemediationRepository } from '../infrastructure/database/in-memory-remediation-repository.js';
import { createInMemoryApprovalRepository } from '../infrastructure/database/in-memory-approval-repository.js';
import { createInMemorySafetyCheckRepository } from '../infrastructure/database/in-memory-safety-check-repository.js';
import { createInMemorySafetyPolicyRepository } from '../infrastructure/database/in-memory-safety-policy-repository.js';
import { createInMemoryExecutionRepository } from '../infrastructure/database/in-memory-execution-repository.js';
import { createInMemoryOutboxRepository } from '../infrastructure/database/in-memory-outbox-repository.js';
import { createInMemorySimulatedConfigRepository } from '../infrastructure/database/in-memory-simulated-config-repository.js';
import { createInMemoryVerificationRepository } from '../infrastructure/database/in-memory-verification-repository.js';
import { createInMemoryClosureRepository } from '../infrastructure/database/in-memory-closure-repository.js';
import { createSimulatedPostActionTelemetryAdapter } from '../infrastructure/telemetry/simulated-post-action-telemetry.adapter.js';
import {
  createDisabledAuthGateway,
  createSupabaseAuthGateway,
} from '../infrastructure/auth/supabase-auth-gateway.js';
import { createHealthController } from '../interfaces/http/controllers/health-controller.js';
import { createDirectoryController } from '../interfaces/http/controllers/directory-controller.js';
import { createTelemetryController } from '../interfaces/http/controllers/telemetry-controller.js';
import { createIncidentController } from '../interfaces/http/controllers/incident-controller.js';
import { createRemediationController } from '../interfaces/http/controllers/remediation-controller.js';
import { createSloController } from '../interfaces/http/controllers/slo-controller.js';
import { createAdvancedSloController } from '../interfaces/http/controllers/advanced-slo-controller.js';
import { createOverviewController } from '../interfaces/http/controllers/overview-controller.js';
import { createMeshController } from '../interfaces/http/controllers/mesh-controller.js';
import { createRequireAuth } from '../interfaces/http/middleware/require-auth.js';
import {
  createEvaluateHistoricalSlo,
  createExportSloConfiguration,
} from '../application/use-cases/evaluate-historical-slo.js';
import { exportOpenSlo } from '../infrastructure/slo/openslo-export.adapter.js';
import { createInMemorySloAlertRepository } from '../infrastructure/database/in-memory-slo-alert-repository.js';
import { createNoopIncidentCommand } from '../application/use-cases/noop-incident-command.js';
import { createResolveAuthenticatedOperator } from '../application/use-cases/resolve-authenticated-operator.js';
import { createListServices } from '../application/use-cases/list-services.js';
import { createListSloConfigs } from '../application/use-cases/list-slo-configs.js';
import { createGetOperatorProfile } from '../application/use-cases/get-operator-profile.js';
import { createCollectObservations } from '../application/use-cases/collect-observations.js';
import { createRetrieveEvidence } from '../application/use-cases/retrieve-evidence.js';
import { createReplayFixture } from '../application/use-cases/replay-fixture.js';
import { createInMemoryTelemetryPollStateRepository } from '../infrastructure/database/in-memory-telemetry-poll-state-repository.js';
import { createInMemoryIncidentDetectionRepository } from '../infrastructure/database/in-memory-incident-detection-repository.js';
import { createInMemoryTelemetryHealthRepository } from '../infrastructure/database/in-memory-telemetry-health-repository.js';
import { createCollectorHealthAdapter } from '../infrastructure/telemetry/collector-health.adapter.js';
import { createAssessTelemetryHealth } from '../application/use-cases/assess-telemetry-health.js';
import { createInjectTelemetryFault } from '../application/use-cases/inject-telemetry-fault.js';
import { createTelemetryHealthController } from '../interfaces/http/controllers/telemetry-health-controller.js';
import { createCorrelateTelemetry } from '../application/use-cases/correlate-telemetry.js';
import { createDetectIncidents } from '../application/use-cases/detect-incidents.js';
import { createPollTelemetry } from '../application/use-cases/poll-telemetry.js';
import { createAutoInvestigateIncident } from '../application/use-cases/auto-investigate-incident.js';
import { createGetTelemetryPollStatus } from '../application/use-cases/get-telemetry-poll-status.js';
import { createDetectForRun } from '../application/use-cases/detect-for-run.js';
import { createCollectAndDetect } from '../application/use-cases/collect-and-detect.js';
import { createEvaluateSli } from '../application/use-cases/evaluate-sli.js';
import { createEvaluateBurnRate } from '../application/use-cases/evaluate-burn-rate.js';
import { createCalculateErrorBudget } from '../application/use-cases/calculate-error-budget.js';
import { createDetectAnomaly } from '../application/use-cases/detect-anomaly.js';
import { createUpdateSloConfiguration } from '../application/use-cases/update-slo-configuration.js';
import { createCorrelateEvidence } from '../application/use-cases/correlate-evidence.js';
import { createRunEvidenceCorrelation } from '../application/use-cases/run-evidence-correlation.js';
import { createRetrieveEvidenceInvestigation } from '../application/use-cases/retrieve-evidence-investigation.js';
import { createValidateAttribution } from '../application/use-cases/validate-attribution.js';
import { createInvestigateIncident } from '../application/use-cases/investigate-incident.js';
import { createInMemoryEvidenceInvestigationRepository } from '../infrastructure/database/in-memory-evidence-investigation-repository.js';
import { createQueryUiLinkBuilder } from '../infrastructure/telemetry/query-ui-links.js';
import { createCircuitBreaker } from '../infrastructure/resilience/circuit-breaker.js';
import { createEvidenceCorrelationController } from '../interfaces/http/controllers/evidence-correlation-controller.js';
import { createReviewAttribution } from '../application/use-cases/review-attribution.js';
import { createAssessBlastRadius } from '../application/use-cases/assess-blast-radius.js';
import { createDetermineSeverity } from '../application/use-cases/determine-severity.js';
import { createProposeRemediation } from '../application/use-cases/propose-remediation.js';
import { createEvaluateActionSafety } from '../application/use-cases/evaluate-action-safety.js';
import { createApproveAction } from '../application/use-cases/approve-action.js';
import { createRejectAction } from '../application/use-cases/reject-action.js';
import { createEditPlan } from '../application/use-cases/edit-plan.js';
import { createExecuteRemediation } from '../application/use-cases/execute-remediation.js';
import { createReplayAction } from '../application/use-cases/replay-action.js';
import { createVerifyRecovery } from '../application/use-cases/verify-recovery.js';
import { createCloseIncident } from '../application/use-cases/close-incident.js';
import { createReopenIncident } from '../application/use-cases/reopen-incident.js';
import { createGetIncidentHistory } from '../application/use-cases/get-incident-history.js';
import { createListIncidents } from '../application/use-cases/list-incidents.js';
import { createGetMeshTopology } from '../application/use-cases/get-mesh-topology.js';
import { createRunIncidentPipeline } from '../application/use-cases/run-incident-pipeline.js';
import { createIncidentTransitionService } from '../application/services/incident-transition.service.js';

/**
 * Composition root — sole place that constructs driven adapters and
 * injects them into controllers / use cases.
 *
 * @param {NodeJS.ProcessEnv} [envSource]
 */
export function createContainer(envSource = process.env) {
  const env = loadEnv(envSource);
  const logger = pino({
    level: env.LOG_LEVEL,
    base: { service: 'cha-bagan-ops-ai-backend' },
  });

  const clock =
    env.CLOCK_MODE === 'simulated'
      ? createSimulatedClockAdapter({ initial: new Date().toISOString() })
      : createSystemClockAdapter();

  const pool = createPgPool({
    connectionString: env.DATABASE_URL,
    ssl: env.DATABASE_SSL,
  });

  const authGateway =
    env.SUPABASE_URL && env.supabasePublishableKey
      ? createSupabaseAuthGateway({
          supabaseUrl: env.SUPABASE_URL,
          publishableKey: env.supabasePublishableKey,
        })
      : createDisabledAuthGateway();

  /** @type {ReturnType<typeof createRepositories> | null} */
  let dbRepos = null;
  /** @type {import('../application/ports/out/unit-of-work.js').UnitOfWork} */
  let unitOfWork;

  if (pool) {
    dbRepos = createRepositories(pool);
    unitOfWork = createPgUnitOfWork(pool);
  }

  const operators =
    dbRepos?.operators ?? createInMemoryOperatorProfileRepository();
  const telemetryRepo =
    dbRepos?.telemetry ?? createInMemoryTelemetryRepository();
  const evidenceRepo =
    dbRepos?.evidence ?? createInMemoryEvidenceRepository();
  const scenarioRuns =
    dbRepos?.scenarioRuns ?? createInMemoryScenarioRunRepository();
  const auditStore =
    dbRepos?.audit ?? createInMemoryAuditStore({ clock });
  const sloEvaluations =
    dbRepos?.sloEvaluations ?? createInMemorySloEvaluationRepository();
  const sloConfigs =
    dbRepos?.sloConfigs ?? createInMemorySloConfigRepository();
  const incidentsPort =
    dbRepos?.incidents ?? createInMemoryIncidentRepository();
  const executionsPort =
    dbRepos?.executions ?? createInMemoryExecutionRepository();
  const outboxPort = dbRepos?.outbox ?? createInMemoryOutboxRepository();
  const simulatedConfigPort =
    dbRepos?.simulatedConfig ?? createInMemorySimulatedConfigRepository();
  const remediationRepoPort =
    dbRepos?.remediation ?? createInMemoryRemediationRepository();
  const approvalsPort =
    dbRepos?.approvals ?? createInMemoryApprovalRepository();
  const safetyChecksPort =
    dbRepos?.safetyChecks ?? createInMemorySafetyCheckRepository();
  const safetyPoliciesPort =
    dbRepos?.safetyPolicies ?? createInMemorySafetyPolicyRepository();
  const verificationsPort =
    dbRepos?.verifications ?? createInMemoryVerificationRepository();
  const closuresPort =
    dbRepos?.closures ?? createInMemoryClosureRepository();
  const attributionsPort =
    dbRepos?.attributions ?? createInMemoryAttributionRepository();
  const blastRadiusPort =
    dbRepos?.blastRadius ?? createInMemoryBlastRadiusRepository();

  if (!pool) {
    unitOfWork = createInMemoryUnitOfWork({
      incidents: incidentsPort,
      audit: auditStore,
      executions: executionsPort,
      outbox: outboxPort,
      remediation: remediationRepoPort,
      approvals: approvalsPort,
      safetyChecks: safetyChecksPort,
      safetyPolicies: safetyPoliciesPort,
      simulatedConfig: simulatedConfigPort,
      verifications: verificationsPort,
      closures: closuresPort,
      attributions: attributionsPort,
      blastRadius: blastRadiusPort,
    });
  }

  const remediationPort = createSimulatedClusterAdapter({
    simulatedConfig: simulatedConfigPort,
    clock,
  });

  const fixturesRoot = env.FIXTURES_DIR
    ? path.resolve(env.FIXTURES_DIR)
    : defaultFixturesRoot();

  const telemetryAdapters = selectTelemetryAdapters({
    mode: env.TELEMETRY_MODE,
    fixturesRoot,
    scenarioCode: env.FIXTURE_SCENARIO_CODE,
    prometheusUrl: env.PROMETHEUS_URL,
    lokiUrl: env.LOKI_URL,
    tempoUrl: env.TEMPO_URL,
    timeoutMs: env.TELEMETRY_REQUEST_TIMEOUT_MS,
    retryMax: env.TELEMETRY_RETRY_MAX,
    prometheusSchema: {
      requestsMetric: env.PROM_REQUESTS_METRIC,
      durationMetric: env.PROM_DURATION_METRIC,
      labels: {
        service: env.PROM_LABEL_SERVICE,
        status: env.PROM_LABEL_STATUS,
        route: env.PROM_LABEL_ROUTE,
        pod: env.PROM_LABEL_POD,
        version: env.PROM_LABEL_VERSION,
        canary: env.PROM_LABEL_CANARY,
        meshRejected: env.PROM_LABEL_MESH_REJECTED,
        trafficSource: env.PROM_LABEL_TRAFFIC_SOURCE,
        attempt: env.PROM_LABEL_ATTEMPT,
        run: env.PROM_LABEL_RUN ?? null,
      },
    },
    lokiSchema: {
      serviceLabel: env.LOKI_LABEL_SERVICE,
      statusField: env.LOKI_STATUS_FIELD,
      pageLimit: env.TELEMETRY_LOG_PAGE_LIMIT,
      maxPages: env.TELEMETRY_LOG_MAX_PAGES,
    },
  });

  const changeEvent = createCompositeChangeAdapter({
    sources: [
      createGitChangeAdapter({
        baseUrl: env.GIT_CHANGE_URL,
        timeoutMs: env.TELEMETRY_TIMEOUT_MS,
        retryMax: env.TELEMETRY_RETRY_MAX,
      }),
      createAuditChangeAdapter({ auditStore }),
      createPgConfigChangeAdapter({ pool }),
      createDeploymentChangeAdapter({
        baseUrl: env.DEPLOYMENT_CHANGE_URL,
        timeoutMs: env.TELEMETRY_TIMEOUT_MS,
        retryMax: env.TELEMETRY_RETRY_MAX,
      }),
    ],
  });

  const pollState =
    dbRepos?.pollState ?? createInMemoryTelemetryPollStateRepository();
  const incidentDetections =
    dbRepos?.incidentDetections ?? createInMemoryIncidentDetectionRepository();
  const telemetryHealth =
    dbRepos?.telemetryHealth ?? createInMemoryTelemetryHealthRepository();
  const collectorHealth = createCollectorHealthAdapter({
    baseUrl: env.OTEL_COLLECTOR_HEALTH_URL,
    timeoutMs: env.TELEMETRY_REQUEST_TIMEOUT_MS,
    clock,
  });

  const ports = {
    clock,
    pollState,
    incidentDetections,
    telemetryHealth,
    collectorHealth,
    authGateway,
    operators,
    services: dbRepos?.services ?? null,
    sloConfigs,
    sloEvaluations,
    telemetry: telemetryRepo,
    evidence: evidenceRepo,
    scenarioRuns,
    incidents: incidentsPort,
    attributions: attributionsPort,
    aiAnalysis: dbRepos?.aiAnalysis ?? createInMemoryAiAnalysisRepository(),
    blastRadius: blastRadiusPort,
    remediation: remediationRepoPort,
    approvals: approvalsPort,
    safetyChecks: safetyChecksPort,
    safetyPolicies: safetyPoliciesPort,
    executions: executionsPort,
    outbox: outboxPort,
    simulatedConfig: simulatedConfigPort,
    verifications: verificationsPort,
    closures: closuresPort,
    audit: auditStore,
    unitOfWork,
    metricsQuery: telemetryAdapters.metricsQuery,
    logQuery: telemetryAdapters.logQuery,
    traceQuery: telemetryAdapters.traceQuery,
    changeEvent,
    reasoning: createReasoning({
      apiKey: env.GROQ_API_KEY,
      modelName: env.LLM_MODEL_NAME,
      timeoutMs: env.LLM_TIMEOUT_MS,
      failureThreshold: env.LLM_CIRCUIT_FAILURE_THRESHOLD,
      resetMs: env.LLM_CIRCUIT_RESET_MS,
    }),
    remediationPort,
    postActionTelemetry: createSimulatedPostActionTelemetryAdapter({
      simulatedConfig: simulatedConfigPort,
      telemetry: telemetryRepo,
      maxStaleMs: env.POST_ACTION_TELEMETRY_STALE_MS,
      clock,
    }),
    notification: createStubNotification(),
    telemetryMode: telemetryAdapters.mode,
    fixturesRoot,
  };

  const transitionService = createIncidentTransitionService({
    incidents: ports.incidents,
    audit: ports.audit,
    clock,
  });

  const resolveAuthenticatedOperator = createResolveAuthenticatedOperator({
    authGateway,
    operators,
    autoProvisionOperators: env.AUTO_PROVISION_OPERATORS !== false,
    // Least privilege for first login — promote via MANAGE_OPERATORS / DB, never default ADMIN.
    defaultOperatorRole: env.DEFAULT_OPERATOR_ROLE ?? 'SRE',
  });

  const listServices = createListServices({
    authGateway,
    operators,
    services: ports.services,
  });
  const listSloConfigs = createListSloConfigs({
    authGateway,
    operators,
    sloConfigs: ports.sloConfigs,
  });
  const getOperatorProfile = createGetOperatorProfile({
    authGateway,
    operators,
  });

  const evaluateSli = createEvaluateSli({
    sloEvaluations: ports.sloEvaluations,
    audit: ports.audit,
    clock,
  });
  const evaluateBurnRate = createEvaluateBurnRate({
    sloEvaluations: ports.sloEvaluations,
    audit: ports.audit,
    clock,
  });
  const calculateErrorBudget = createCalculateErrorBudget({
    sloEvaluations: ports.sloEvaluations,
    audit: ports.audit,
    clock,
  });
  const detectAnomaly = createDetectAnomaly({
    sloEvaluations: ports.sloEvaluations,
    incidents: ports.incidents,
    incidentDetections: ports.incidentDetections,
    audit: ports.audit,
    clock,
  });
  const updateSloConfiguration = createUpdateSloConfiguration({
    sloConfigs: ports.sloConfigs,
    audit: ports.audit,
    clock,
  });

  const sloAlerts = dbRepos?.sloAlerts ?? createInMemorySloAlertRepository();
  ports.sloAlerts = sloAlerts;
  /** @type {Map<string, any>} */
  const sloEvaluationCache = new Map();

  const evaluateHistoricalSlo = createEvaluateHistoricalSlo({
    sloEvaluations: ports.sloEvaluations,
    sloAlerts,
    audit: ports.audit,
    outbox: ports.outbox,
    clock,
  });
  const exportSloConfiguration = createExportSloConfiguration({
    sloConfigs: ports.sloConfigs,
    exportOpenSlo,
  });

  const correlateEvidence = createCorrelateEvidence({
    evidence: ports.evidence,
    telemetry: ports.telemetry,
    changeEvent: ports.changeEvent,
  });

  const evidenceInvestigations =
    dbRepos?.evidenceInvestigations ??
    createInMemoryEvidenceInvestigationRepository();
  ports.evidenceInvestigations = evidenceInvestigations;

  const buildQueryUiLink = createQueryUiLinkBuilder({
    prometheusUrl: env.PROMETHEUS_URL,
    lokiUrl: env.LOKI_URL,
    tempoUrl: env.TEMPO_URL,
    grafanaUrl: env.GRAFANA_URL,
  });

  const runEvidenceCorrelation = createRunEvidenceCorrelation({
    incidents: ports.incidents,
    evidence: ports.evidence,
    investigations: evidenceInvestigations,
    metricsQuery: ports.metricsQuery,
    logQuery: ports.logQuery,
    traceQuery: ports.traceQuery,
    changeEvent: ports.changeEvent,
    telemetry: ports.telemetry,
    services: ports.services,
    audit: ports.audit,
    outbox: ports.outbox,
    clock,
    buildQueryUiLink,
    budgetConfig: {
      maxQueriesPerIncident: env.EVIDENCE_MAX_QUERIES_PER_INCIDENT,
      maxConcurrentQueries: env.EVIDENCE_MAX_CONCURRENT_QUERIES,
      maxReturnedRecords: env.EVIDENCE_MAX_RETURNED_RECORDS,
      maxLookbackMs: env.EVIDENCE_MAX_LOOKBACK_MS,
      queryTimeoutMs: env.EVIDENCE_QUERY_TIMEOUT_MS,
      maxInvestigationDurationMs: env.EVIDENCE_MAX_INVESTIGATION_MS,
      maxRetryAttempts: env.TELEMETRY_RETRY_MAX,
      maxGraphNodes: env.EVIDENCE_MAX_GRAPH_NODES,
      maxGraphEdges: env.EVIDENCE_MAX_GRAPH_EDGES,
    },
    metricNames: {
      requests: env.PROM_REQUESTS_METRIC,
      duration: env.PROM_DURATION_METRIC,
    },
    circuitBreakers: {
      metrics: createCircuitBreaker({
        failureThreshold: env.LLM_CIRCUIT_FAILURE_THRESHOLD,
        resetMs: env.LLM_CIRCUIT_RESET_MS,
      }),
      logs: createCircuitBreaker({
        failureThreshold: env.LLM_CIRCUIT_FAILURE_THRESHOLD,
        resetMs: env.LLM_CIRCUIT_RESET_MS,
      }),
      traces: createCircuitBreaker({
        failureThreshold: env.LLM_CIRCUIT_FAILURE_THRESHOLD,
        resetMs: env.LLM_CIRCUIT_RESET_MS,
      }),
    },
  });
  const retrieveEvidenceInvestigation = createRetrieveEvidenceInvestigation({
    investigations: evidenceInvestigations,
    evidence: ports.evidence,
  });

  const validateAttribution = createValidateAttribution();
  const investigateIncident = createInvestigateIncident({
    incidents: ports.incidents,
    evidence: ports.evidence,
    reasoning: ports.reasoning,
    attributions: ports.attributions,
    aiAnalysis: ports.aiAnalysis,
    telemetry: ports.telemetry,
    changeEvent: ports.changeEvent,
    audit: ports.audit,
    clock,
    runEvidenceCorrelation,
  });
  const reviewAttribution = createReviewAttribution({
    attributions: ports.attributions,
    incidents: ports.incidents,
    aiAnalysis: ports.aiAnalysis,
    audit: ports.audit,
    clock,
  });

  const assessBlastRadius = createAssessBlastRadius({
    incidents: ports.incidents,
    telemetry: ports.telemetry,
    attributions: ports.attributions,
    evidence: ports.evidence,
    blastRadius: ports.blastRadius,
    audit: ports.audit,
    clock,
  });
  const determineSeverity = createDetermineSeverity({
    incidents: ports.incidents,
    telemetry: ports.telemetry,
    attributions: ports.attributions,
    evidence: ports.evidence,
    blastRadius: ports.blastRadius,
    sloEvaluations: ports.sloEvaluations,
    audit: ports.audit,
    clock,
  });

  const proposeRemediation = createProposeRemediation({
    incidents: ports.incidents,
    remediation: ports.remediation,
    attributions: ports.attributions,
    blastRadius: ports.blastRadius,
    evidence: ports.evidence,
    reasoning: ports.reasoning,
    audit: ports.audit,
    configObjects: dbRepos?.configObjects ?? null,
    clock,
  });
  const evaluateActionSafety = createEvaluateActionSafety({
    remediation: ports.remediation,
    safetyChecks: ports.safetyChecks,
    safetyPolicies: ports.safetyPolicies,
    approvals: ports.approvals,
    changeEvent: ports.changeEvent,
    blastRadius: ports.blastRadius,
    audit: ports.audit,
    clock,
  });
  const approveAction = createApproveAction({
    remediation: ports.remediation,
    approvals: ports.approvals,
    audit: ports.audit,
    clock,
  });
  const rejectAction = createRejectAction({
    remediation: ports.remediation,
    approvals: ports.approvals,
    audit: ports.audit,
    clock,
  });
  const editPlan = createEditPlan({
    remediation: ports.remediation,
    approvals: ports.approvals,
    audit: ports.audit,
    clock,
  });

  const replayAction = createReplayAction({
    incidents: ports.incidents,
    executions: ports.executions,
    audit: ports.audit,
    clock,
  });
  const executeRemediation = createExecuteRemediation({
    incidents: ports.incidents,
    remediationRepo: ports.remediation,
    executions: ports.executions,
    approvals: ports.approvals,
    safetyChecks: ports.safetyChecks,
    safetyPolicies: ports.safetyPolicies,
    outbox: ports.outbox,
    remediationPort: ports.remediationPort,
    unitOfWork: ports.unitOfWork ?? null,
    changeEvent: ports.changeEvent,
    blastRadius: ports.blastRadius,
    audit: ports.audit,
    clock,
    evaluateActionSafety,
  });

  const verifyRecovery = createVerifyRecovery({
    incidents: ports.incidents,
    executions: ports.executions,
    verifications: ports.verifications,
    attributions: ports.attributions,
    blastRadius: ports.blastRadius,
    postActionTelemetry: ports.postActionTelemetry,
    remediation: ports.remediation,
    audit: ports.audit,
    clock,
    maxRecoveryAttempts: env.MAX_RECOVERY_ATTEMPTS,
    verificationWindowSeconds: env.VERIFICATION_WINDOW_SECONDS,
  });
  const closeIncident = createCloseIncident({
    incidents: ports.incidents,
    verifications: ports.verifications,
    closures: ports.closures,
    audit: ports.audit,
    unitOfWork,
    clock,
    maxVerificationAgeMs: env.MAX_VERIFICATION_AGE_MS,
  });
  const reopenIncident = createReopenIncident({
    incidents: ports.incidents,
    closures: ports.closures,
    verifications: ports.verifications,
    audit: ports.audit,
    clock,
  });
  const getIncidentHistory = createGetIncidentHistory({
    incidents: ports.incidents,
    verifications: ports.verifications,
    closures: ports.closures,
    executions: ports.executions,
    attributions: ports.attributions,
    remediation: ports.remediation,
    audit: ports.audit,
  });
  const listIncidents = createListIncidents({
    incidents: ports.incidents,
  });
  const runIncidentPipeline = createRunIncidentPipeline({
    detectAnomaly,
    investigateIncident,
    assessBlastRadius,
    determineSeverity,
    proposeRemediation,
    evaluateActionSafety,
    approveAction,
    executeRemediation,
    verifyRecovery,
    closeIncident,
    incidents: ports.incidents,
    audit: ports.audit,
    clock,
  });

  const collectObservations = createCollectObservations({
    metricsQuery: ports.metricsQuery,
    logQuery: ports.logQuery,
    traceQuery: ports.traceQuery,
    changeEvent: ports.changeEvent,
    evidence: ports.evidence,
    telemetry: ports.telemetry,
    services: ports.services,
    clock,
  });

  const retrieveEvidence = createRetrieveEvidence({
    evidence: ports.evidence,
    telemetry: ports.telemetry,
    scenarioRuns: ports.scenarioRuns,
  });

  const detectForRun = createDetectForRun({
    telemetry: ports.telemetry,
    sloConfigs: ports.sloConfigs,
    detectAnomaly,
    clock,
  });
  const collectAndDetect = createCollectAndDetect({
    collectObservations,
    detectForRun,
  });

  // --- Autonomous telemetry pipeline (poll worker -> detection -> investigation) -----
  const pollRuntime = {
    runId: /** @type {string|null} */ (env.TELEMETRY_POLL_RUN_ID ?? null),
    workerRunning: false,
  };
  const correlateTelemetry = createCorrelateTelemetry({
    allowLogOnly: env.TELEMETRY_ALLOW_LOG_ONLY_SLI,
  });
  const detectIncidents = createDetectIncidents({
    detectAnomaly,
    minEligibleRequests: env.AUTO_DETECTION_MIN_ELIGIBLE_REQUESTS,
  });
  const autoInvestigateIncident = createAutoInvestigateIncident({
    investigateIncident,
    runIncidentPipeline,
    incidents: ports.incidents,
    audit: ports.audit,
    enabled: env.AUTO_INVESTIGATION_ENABLED,
    proposePlan: env.AUTO_PLAN_PROPOSAL_ENABLED,
  });
  const pollTelemetry = createPollTelemetry({
    metricsQuery: ports.metricsQuery,
    logQuery: ports.logQuery,
    collectObservations,
    evidence: ports.evidence,
    pollState: ports.pollState,
    sloConfigs: ports.sloConfigs,
    correlate: correlateTelemetry,
    detectIncidents,
    autoInvestigate: autoInvestigateIncident,
    clock,
    workerId: `${os.hostname()}:${process.pid}`,
    config: {
      mode: env.TELEMETRY_MODE,
      queryWindowMs: env.TELEMETRY_QUERY_WINDOW_MS,
      overlapMs: env.TELEMETRY_QUERY_OVERLAP_MS,
      maxCatchUpMs: env.TELEMETRY_MAX_CATCHUP_MS,
      staleMs: env.TELEMETRY_STALE_MS,
      leaseTtlMs: env.TELEMETRY_LEASE_TTL_MS,
      bucketMs: env.TELEMETRY_SLI_BUCKET_MS,
      autoDetectionEnabled: env.AUTO_DETECTION_ENABLED,
      maxObservationsPerPoll: env.TELEMETRY_MAX_OBSERVATIONS_PER_POLL,
      // another instance's cycle inside half an interval makes this one redundant
      minPollIntervalMs: Math.floor(env.TELEMETRY_POLL_INTERVAL_MS / 2),
    },
  });
  const getTelemetryPollStatus = createGetTelemetryPollStatus({
    pollState: ports.pollState,
    incidents: ports.incidents,
    clock,
    runtime: () => ({
      enabled: env.TELEMETRY_POLL_ENABLED,
      mode: env.TELEMETRY_MODE,
      intervalMs: env.TELEMETRY_POLL_INTERVAL_MS,
      queryWindowMs: env.TELEMETRY_QUERY_WINDOW_MS,
      autoDetectionEnabled: env.AUTO_DETECTION_ENABLED,
      autoInvestigationEnabled: env.AUTO_INVESTIGATION_ENABLED,
      runId: pollRuntime.runId,
      workerRunning: pollRuntime.workerRunning,
    }),
  });

  const replayFixture = createReplayFixture({
    locateRequestsFixture: (scenarioCode) =>
      locateOfficialFixture({
        fixturesRoot,
        scenarioCode,
        artifact: 'requests',
      }),
    loadCompactFixture,
    scenarioRuns: ports.scenarioRuns,
    telemetry: ports.telemetry,
    evidence: ports.evidence,
    services: ports.services,
    collectObservations,
    detectForRun,
    clock,
  });

  const healthController = createHealthController({
    clock,
    requireDatabase: env.READINESS_REQUIRE_DATABASE,
    checkDatabase: () => checkDatabase(pool),
  });

  const directoryController = createDirectoryController({
    listServices,
    listSloConfigs,
    getOperatorProfile,
  });

  const telemetryController = createTelemetryController({
    // HTTP ingestion detects immediately after storing new observations.
    collectObservations: collectAndDetect,
    retrieveEvidence,
    replayFixture,
    getTelemetryPollStatus,
  });

  const assessTelemetryHealth = createAssessTelemetryHealth({
    collectorHealth: ports.collectorHealth,
    metricsQuery: ports.metricsQuery,
    logQuery: ports.logQuery,
    traceQuery: ports.traceQuery,
    telemetryHealth: ports.telemetryHealth,
    clock,
    freshnessMs: env.TELEMETRY_STALE_MS,
    recoveringWindowMs: env.TELEMETRY_RECOVERING_WINDOW_MS,
  });
  const injectTelemetryFault = createInjectTelemetryFault({
    telemetryHealth: ports.telemetryHealth,
    clock,
    simulationEnabled: env.TELEMETRY_FAULT_INJECTION_ENABLED,
  });
  const telemetryHealthController = createTelemetryHealthController({
    assessTelemetryHealth,
    injectTelemetryFault,
    telemetryHealth: ports.telemetryHealth,
  });

  const getMeshTopology = createGetMeshTopology();

  const incidentController = createIncidentController({
    listIncidents,
    getIncidentHistory,
    investigateIncident,
    reviewAttribution,
    assessBlastRadius,
    determineSeverity,
    proposeRemediation,
    verifyRecovery,
    closeIncident,
    reopenIncident,
    listIncidentDetections: (incidentId, options) =>
      ports.incidentDetections.listByIncident(incidentId, options),
  });

  const remediationController = createRemediationController({
    evaluateActionSafety,
    approveAction,
    rejectAction,
    editPlan,
    executeRemediation,
    replayAction,
  });

  const sloController = createSloController({
    evaluateSli,
    evaluateBurnRate,
    calculateErrorBudget: calculateErrorBudget,
    detectAnomaly,
    updateSloConfiguration,
    listSliByRun:
      typeof ports.sloEvaluations?.listSliByRun === 'function'
        ? (runId) => ports.sloEvaluations.listSliByRun(runId)
        : null,
    listSliPage:
      typeof ports.sloEvaluations?.listSliPage === 'function'
        ? (runId, page) => ports.sloEvaluations.listSliPage(runId, page)
        : null,
  });

  const advancedSloController = createAdvancedSloController({
    sloConfigs: ports.sloConfigs,
    sloAlerts,
    evaluateHistoricalSlo,
    exportSloConfiguration,
    updateSloConfiguration,
    evaluationCache: sloEvaluationCache,
    listSliByConfig:
      typeof ports.sloEvaluations?.listSliByRun === 'function'
        ? async (configId, query) => {
            // Prefer cache; fall back to empty when no run-scoped listing for config alone.
            const cached = sloEvaluationCache.get(configId);
            if (cached?.result) {
              return [
                {
                  sli: cached.result.availability?.sli,
                  status: cached.result.evaluationStatus,
                  windowStart: cached.result.windowStart,
                  windowEnd: cached.result.windowEnd,
                  coveragePercent: cached.result.coverage?.coveragePercent,
                },
              ];
            }
            void query;
            return [];
          }
        : null,
  });

  const overviewController = createOverviewController({
    listIncidents,
    listServices,
    checkDatabase: () => checkDatabase(pool),
    requireDatabase: env.READINESS_REQUIRE_DATABASE,
    clock,
  });

  const meshController = createMeshController({ getMeshTopology });

  const evidenceCorrelationController = createEvidenceCorrelationController({
    runEvidenceCorrelation,
    retrieveEvidenceInvestigation,
  });

  const requireAuth = createRequireAuth({ resolveAuthenticatedOperator });

  const useCases = {
    incidentCommand: createNoopIncidentCommand(),
    resolveAuthenticatedOperator,
    listServices,
    listSloConfigs,
    getOperatorProfile,
    collectObservations,
    collectAndDetect,
    detectForRun,
    pollTelemetry,
    detectIncidents,
    autoInvestigateIncident,
    getTelemetryPollStatus,
    assessTelemetryHealth,
    injectTelemetryFault,
    retrieveEvidence,
    replayFixture,
    evaluateSli,
    evaluateBurnRate,
    calculateErrorBudget,
    detectAnomaly,
    updateSloConfiguration,
    evaluateHistoricalSlo,
    exportSloConfiguration,
    correlateEvidence,
    runEvidenceCorrelation,
    retrieveEvidenceInvestigation,
    validateAttribution,
    investigateIncident,
    reviewAttribution,
    assessBlastRadius,
    determineSeverity,
    proposeRemediation,
    evaluateActionSafety,
    approveAction,
    rejectAction,
    editPlan,
    executeRemediation,
    replayAction,
    verifyRecovery,
    closeIncident,
    reopenIncident,
    getIncidentHistory,
    listIncidents,
    getMeshTopology,
    runIncidentPipeline,
    transitionService,
  };

  return {
    env,
    logger,
    pool,
    ports,
    useCases,
    pollRuntime,
    healthController,
    directoryController,
    telemetryController,
    telemetryHealthController,
    incidentController,
    remediationController,
    sloController,
    advancedSloController,
    overviewController,
    meshController,
    evidenceCorrelationController,
    requireAuth,
    async dispose() {
      if (pool) {
        await pool.end();
      }
    },
  };
}
