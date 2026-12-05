import { randomUUID } from 'node:crypto';
import { correlateEvidence } from '../../domain/engines/evidence-correlation.engine.js';
import { runCorrelationStrategies } from '../../domain/engines/evidence-correlation-strategies.engine.js';
import { detectOrphanClientSpans } from '../../domain/engines/orphan-client-span.engine.js';
import { buildEvidenceGraph } from '../../domain/engines/evidence-graph.engine.js';
import {
  assessEvidenceCompleteness,
  buildEvidenceBundleContract,
} from '../../domain/engines/evidence-completeness.engine.js';
import { planEvidenceQueries } from '../../domain/engines/evidence-query-plan.engine.js';
import {
  authorizeQuery,
  createQueryBudgetState,
  queryFingerprint,
  recordQueryExecution,
} from '../../domain/policies/evidence-query-budget.policy.js';
import {
  normalizeEvidenceLabels,
  resolveServiceIdentity,
} from '../../domain/policies/evidence-label-normalization.policy.js';
import { EDGE_PATH_EDGES } from '../../domain/value-objects/service-topology.js';
import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * R9 — Create investigation context, plan/execute bounded queries, correlate,
 * build graph/gaps/bundle. Controllers must call this instead of querying backends.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   evidence: import('../ports/out/evidence-repository.js').EvidenceRepository,
 *   investigations: import('../ports/out/evidence-investigation-repository.js').EvidenceInvestigationRepository,
 *   metricsQuery: import('../ports/out/metrics-query.js').MetricsQuery,
 *   logQuery: import('../ports/out/log-query.js').LogQuery,
 *   traceQuery: import('../ports/out/trace-query.js').TraceQuery,
 *   changeEvent?: import('../ports/out/change-event.js').ChangeEvent | null,
 *   telemetry?: import('../ports/out/telemetry-repository.js').TelemetryRepository | null,
 *   services?: import('../ports/out/service-repository.js').ServiceRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   outbox?: { append?: Function } | null,
 *   clock: import('../ports/out/clock.js').Clock,
 *   buildQueryUiLink?: (q: { signalType: string, expression: string, windowStart: string, windowEnd: string, dataSource: string }) => string|null,
 *   budgetConfig?: Partial<import('../../domain/policies/evidence-query-budget.policy.js').QueryBudgetConfig>,
 *   metricNames?: { requests?: string, duration?: string },
 *   circuitBreakers?: { metrics?: { exec: Function }, logs?: { exec: Function }, traces?: { exec: Function } },
 * }} deps
 */
export function createRunEvidenceCorrelation(deps) {
  /**
   * @param {{
   *   incidentId: string,
   *   windowStart?: string,
   *   windowEnd?: string,
   *   routes?: string[],
   *   merchantId?: string,
   *   anomalyType?: string,
   *   sloEvaluationId?: string,
   *   traceIds?: string[],
   *   requestIds?: string[],
   *   expandDependencies?: boolean,
   *   skipLiveQueries?: boolean,
   * }} input
   */
  return async function runEvidenceCorrelation(input) {
    if (!deps.incidents) throw new DependencyUnavailableError('Incident store unavailable');
    if (!deps.investigations) {
      throw new DependencyUnavailableError('Evidence investigation store unavailable');
    }

    const incident = await deps.incidents.findById(input.incidentId);
    if (!incident) throw new NotFoundError(`Incident ${input.incidentId} not found`);

    const windowEnd = input.windowEnd ?? deps.clock.nowIso();
    const detectedMs = Date.parse(incident.detectedAt);
    const anchorMs = Number.isNaN(detectedMs)
      ? Date.parse(windowEnd)
      : Math.min(detectedMs, Date.parse(windowEnd));
    const windowStart =
      input.windowStart ?? new Date(anchorMs - 15 * 60_000).toISOString();

    const dependencyEdges = EDGE_PATH_EDGES.filter(
      (e) => e.callerId === incident.serviceId || e.calleeId === incident.serviceId,
    );
    // Expand dependencies only when explicitly requested — keeps correlate interactive.
    const dependencyServiceIds = input.expandDependencies === true
      ? [
          ...new Set(
            dependencyEdges.flatMap((e) => [e.callerId, e.calleeId]).filter(
              (id) => id !== incident.serviceId,
            ),
          ),
        ]
      : [];

    /** @type {Set<string>} */
    let knownServices = new Set();
    if (deps.services) {
      const listed = await deps.services.list({ activeOnly: false });
      knownServices = new Set(listed.map((s) => s.id));
    }

    const budgetState0 = createQueryBudgetState(deps.budgetConfig, Date.parse(deps.clock.nowIso()) || Date.now());
    // Cap interactive correlate to a small, high-priority plan so the UI does not hang.
    const interactiveQueryCap = Math.min(8, budgetState0.config.maxQueriesPerIncident);
    const { plans: plannedAll, clampedWindow } = planEvidenceQueries({
      serviceId: incident.serviceId,
      windowStart,
      windowEnd,
      routes: input.routes,
      dependencyServiceIds,
      traceIds: input.traceIds,
      requestIds: input.requestIds,
      maxLookbackMs: budgetState0.config.maxLookbackMs,
      maxQueries: interactiveQueryCap,
      metricNames: deps.metricNames,
    });
    // Prefer core METRIC/LOG/TRACE; defer CHANGE until dependencies are expanded.
    const plans = plannedAll
      .filter((p) => input.expandDependencies === true || p.signalType !== 'CHANGE')
      .filter((p) => {
        // Skip speculative overflow metrics unless expanded — they often 404/empty slowly.
        if (input.expandDependencies === true) return true;
        if (p.signalType !== 'METRIC') return true;
        return !/overflow|pending_requests/i.test(p.expression);
      })
      .slice(0, interactiveQueryCap);
    const queryTimeoutMs = budgetState0.config.queryTimeoutMs ?? 3_000;

    const investigationId = randomUUID();
    const nowIso = deps.clock.nowIso();
    const investigation = await deps.investigations.saveInvestigation({
      id: investigationId,
      incidentId: incident.id,
      runId: incident.runId,
      serviceId: incident.serviceId,
      routes: input.routes ?? [],
      merchantId: input.merchantId ?? null,
      windowStart: clampedWindow.windowStart,
      windowEnd: clampedWindow.windowEnd,
      anomalyType: input.anomalyType ?? incident.category ?? null,
      sloEvaluationId: input.sloEvaluationId ?? null,
      dependencyGraph: { edges: dependencyEdges },
      telemetryAvailability: {},
      queryBudget: {
        executedQueries: 0,
        remainingQueries: budgetState0.remainingQueries,
        budgetExhausted: false,
        config: budgetState0.config,
      },
      status: 'QUERYING',
      version: (await nextInvestigationVersion(deps.investigations, incident.id)),
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await emitAudit(deps, {
      incidentId: incident.id,
      eventType: 'evidence_investigation_created',
      payload: { investigationId, serviceId: incident.serviceId },
    });

    /** @type {import('../../domain/engines/evidence-correlation.engine.js').EvidenceItem[]} */
    let evidenceItems = [];
    // Latest capped rows only — windowed scans on fat evidence payloads were ~25s+ on remote PG.
    const stored = await deps.evidence.listByRun(incident.runId, {
      serviceId: incident.serviceId,
      limit: 100,
    });
    evidenceItems = stored.map(mapStoredEvidence);

    /** Also include dependency-scoped stored evidence when expanding. */
    for (const dep of dependencyServiceIds) {
      const depRows = await deps.evidence.listByRun(incident.runId, {
        serviceId: dep,
        limit: 50,
      });
      evidenceItems.push(...depRows.map(mapStoredEvidence));
    }

    /** @type {import('../ports/out/evidence-investigation-repository.js').EvidenceQueryRecord[]} */
    const queryRecords = [];
    /** @type {Record<string, boolean>} */
    const sourceAvailability = { metrics: true, logs: true, traces: true, changes: true };
    let budget = budgetState0;

    if (!input.skipLiveQueries) {
      for (const plan of plans) {
        const fingerprint = queryFingerprint({
          signalType: plan.signalType,
          expression: plan.expression,
          windowStart: plan.windowStart,
          windowEnd: plan.windowEnd,
          serviceId: plan.serviceId,
        });
        const auth = authorizeQuery(budget, fingerprint, {
          nowMs: Date.parse(deps.clock.nowIso()) || Date.now(),
        });
        if (!auth.allowed) {
          if (auth.reason === 'DUPLICATE_QUERY') continue;
          const denied = await deps.investigations.saveQuery({
            id: randomUUID(),
            investigationId,
            incidentId: incident.id,
            signalType: plan.signalType,
            adapterName: plan.adapterHint,
            dataSource: plan.adapterHint,
            queryExpression: plan.expression,
            windowStart: plan.windowStart,
            windowEnd: plan.windowEnd,
            status: 'BUDGET_DENIED',
            resultCount: 0,
            durationMs: 0,
            errorDetails: auth.reason ?? 'QUERY_BUDGET_EXHAUSTED',
            uiLink: null,
            evidenceIds: [],
            metadata: { fingerprint },
          });
          queryRecords.push(denied);
          budget = { ...auth.state, budgetExhausted: true, remainingQueries: 0 };
          await emitAudit(deps, {
            incidentId: incident.id,
            eventType: 'query_budget_exhausted',
            payload: { investigationId, reason: auth.reason },
          });
          break;
        }

        const started = Date.now();
        /** @type {Partial<import('../ports/out/evidence-investigation-repository.js').EvidenceQueryRecord>} */
        let queryResult = {
          signalType: plan.signalType,
          adapterName: plan.adapterHint,
          dataSource: plan.adapterHint,
          queryExpression: plan.expression,
          windowStart: plan.windowStart,
          windowEnd: plan.windowEnd,
          resultCount: 0,
          evidenceIds: [],
          status: 'SUCCEEDED',
          errorDetails: null,
        };

        try {
          if (plan.signalType === 'METRIC') {
            const exec = deps.circuitBreakers?.metrics?.exec ?? ((fn) => fn());
            const parsed = parseMetricExpression(plan.expression, plan.serviceId);
            const metrics = await withTimeout(
              exec(() =>
                deps.metricsQuery.query({
                  service: plan.serviceId,
                  from: plan.windowStart,
                  to: plan.windowEnd,
                  metricName: parsed.metricName,
                  labels: parsed.labels,
                }),
              ),
              queryTimeoutMs,
              `metrics query timeout after ${queryTimeoutMs}ms`,
            );
            const samples = Array.isArray(metrics?.samples)
              ? metrics.samples
              : Array.isArray(metrics?.series)
                ? metrics.series
                : [];
            queryResult.resultCount = samples.length;
            if (samples.length > 0) {
              const record = await appendEvidenceSafe(deps, {
                runId: incident.runId,
                kind: 'METRIC',
                source: 'r9-prometheus-or-fixture',
                sourceKey: `r9:${investigationId}:${fingerprint}`,
                serviceId: plan.serviceId,
                observedAt: plan.windowEnd,
                windowStart: plan.windowStart,
                windowEnd: plan.windowEnd,
                queryLocator: {
                  signalType: 'METRIC',
                  expression: plan.expression,
                  investigationId,
                },
                payload: {
                  kind: 'METRIC',
                  samples: samples.slice(0, budget.config.maxReturnedRecords),
                  query: plan.expression,
                },
                contentDigest: fingerprint,
              });
              if (record) {
                queryResult.evidenceIds = [record.id];
                evidenceItems.push(mapStoredEvidence(record));
              }
            }
          } else if (plan.signalType === 'LOG') {
            const exec = deps.circuitBreakers?.logs?.exec ?? ((fn) => fn());
            const logs = await withTimeout(
              exec(() =>
                deps.logQuery.query({
                  service: plan.serviceId,
                  from: plan.windowStart,
                  to: plan.windowEnd,
                  query: plan.expression,
                }),
              ),
              queryTimeoutMs,
              `logs query timeout after ${queryTimeoutMs}ms`,
            );
            const entries = Array.isArray(logs?.entries) ? logs.entries : [];
            queryResult.resultCount = entries.length;
            if (entries.length > 0) {
              const record = await appendEvidenceSafe(deps, {
                runId: incident.runId,
                kind: 'LOG',
                source: 'r9-loki-or-fixture',
                sourceKey: `r9:${investigationId}:${fingerprint}`,
                serviceId: plan.serviceId,
                observedAt: plan.windowEnd,
                windowStart: plan.windowStart,
                windowEnd: plan.windowEnd,
                queryLocator: {
                  signalType: 'LOG',
                  expression: plan.expression,
                  investigationId,
                },
                payload: {
                  kind: 'LOG',
                  entries: entries.slice(0, budget.config.maxReturnedRecords),
                  query: plan.expression,
                },
                contentDigest: fingerprint,
              });
              if (record) {
                queryResult.evidenceIds = [record.id];
                evidenceItems.push(mapStoredEvidence(record));
              }
            }
          } else if (plan.signalType === 'TRACE') {
            if (!plan.traceId) {
              queryResult.status = 'UNSUPPORTED';
              queryResult.errorDetails = 'Trace query requires an explicit trace id';
            } else {
              const exec = deps.circuitBreakers?.traces?.exec ?? ((fn) => fn());
              const traces = await withTimeout(
                exec(() =>
                  deps.traceQuery.query({
                    service: plan.serviceId,
                    from: plan.windowStart,
                    to: plan.windowEnd,
                    traceId: plan.traceId,
                  }),
                ),
                queryTimeoutMs,
                `traces query timeout after ${queryTimeoutMs}ms`,
              );
              const spans = Array.isArray(traces?.spans) ? traces.spans : [];
              queryResult.resultCount = spans.length;
              if (spans.length > 0) {
                const record = await appendEvidenceSafe(deps, {
                  runId: incident.runId,
                  kind: 'TRACE',
                  source: 'r9-tempo-or-fixture',
                  sourceKey: `r9:${investigationId}:${fingerprint}`,
                  serviceId: plan.serviceId,
                  observedAt: plan.windowEnd,
                  windowStart: plan.windowStart,
                  windowEnd: plan.windowEnd,
                  traceId: plan.traceId,
                  spanId: spans[0]?.spanId ?? null,
                  queryLocator: {
                    signalType: 'TRACE',
                    expression: plan.expression,
                    investigationId,
                    traceId: plan.traceId,
                  },
                  payload: {
                    kind: 'TRACE',
                    traceId: plan.traceId,
                    spans: spans.slice(0, budget.config.maxReturnedRecords),
                  },
                  contentDigest: fingerprint,
                });
                if (record) {
                  queryResult.evidenceIds = [record.id];
                  evidenceItems.push(mapStoredEvidence(record));
                }
              }
            }
          } else if (plan.signalType === 'CHANGE' && deps.changeEvent) {
            const changes = await deps.changeEvent.listChanges({
              service: plan.serviceId,
              runId: incident.runId,
              from: plan.windowStart,
              to: plan.windowEnd,
            });
            queryResult.resultCount = (changes ?? []).length;
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const code = /** @type {any} */ (error)?.code;
          queryResult.status = code === 'QUERY_TIMEOUT' ? 'TIMEOUT' : 'FAILED';
          queryResult.errorDetails = message;
          if (plan.signalType === 'METRIC') sourceAvailability.metrics = false;
          if (plan.signalType === 'LOG') sourceAvailability.logs = false;
          if (plan.signalType === 'TRACE') sourceAvailability.traces = false;
          await emitAudit(deps, {
            incidentId: incident.id,
            eventType: 'evidence_query_failed',
            payload: {
              investigationId,
              signalType: plan.signalType,
              error: message,
            },
          });
        }

        budget = recordQueryExecution(budget, fingerprint);
        const durationMs = Date.now() - started;
        const uiLink =
          deps.buildQueryUiLink?.({
            signalType: plan.signalType,
            expression: plan.expression,
            windowStart: plan.windowStart,
            windowEnd: plan.windowEnd,
            dataSource: plan.adapterHint,
          }) ?? null;

        const saved = await deps.investigations.saveQuery({
          id: randomUUID(),
          investigationId,
          incidentId: incident.id,
          signalType: /** @type {any} */ (queryResult.signalType),
          adapterName: String(queryResult.adapterName),
          dataSource: String(queryResult.dataSource),
          queryExpression: String(queryResult.queryExpression),
          windowStart: String(queryResult.windowStart),
          windowEnd: String(queryResult.windowEnd),
          executedAt: deps.clock.nowIso(),
          resultCount: Number(queryResult.resultCount ?? 0),
          durationMs,
          status: /** @type {any} */ (queryResult.status ?? 'SUCCEEDED'),
          errorDetails: queryResult.errorDetails ?? null,
          uiLink,
          evidenceIds: queryResult.evidenceIds ?? [],
          metadata: { fingerprint, rationale: plan.rationale },
        });
        queryRecords.push(saved);

        if (saved.status === 'SUCCEEDED') {
          await emitAudit(deps, {
            incidentId: incident.id,
            eventType: 'evidence_query_executed',
            payload: {
              investigationId,
              queryId: saved.id,
              signalType: saved.signalType,
              resultCount: saved.resultCount,
            },
          });
        }
      }
    }

    // Deduplicate evidence items by id.
    const byId = new Map(evidenceItems.map((e) => [e.id, e]));
    evidenceItems = [...byId.values()];

    // Service identity gaps (cap — per-row INFORMATIONAL noise bloated bundles).
    /** @type {import('../../domain/engines/evidence-correlation-strategies.engine.js').CorrelationGap[]} */
    const identityGaps = [];
    for (const item of evidenceItems) {
      if (identityGaps.length >= 40) break;
      if (!item.serviceId) continue;
      const resolved = resolveServiceIdentity(item.serviceId, knownServices);
      if (resolved.status !== 'RESOLVED') {
        identityGaps.push({
          gapType: resolved.gapType ?? 'UNKNOWN_SERVICE',
          affectedEvidenceIds: [item.id],
          reason: resolved.reason ?? 'Unresolved service identity',
          attributionImpact:
            resolved.status === 'AMBIGUOUS' ? 'BLOCKING' : 'DEGRADING',
          details: { candidate: item.serviceId },
        });
      }
      const labels = normalizeEvidenceLabels({
        ...(item.labels ?? {}),
        ...(item.payload ?? {}),
      });
      if (
        labels.serviceId &&
        item.serviceId &&
        labels.serviceId !== item.serviceId &&
        labels.serviceId !== resolveServiceIdentity(labels.serviceId, knownServices).serviceId
      ) {
        identityGaps.push({
          gapType: 'CONFLICTING_LABELS',
          affectedEvidenceIds: [item.id],
          reason: `Label service ${labels.serviceId} conflicts with evidence service ${item.serviceId}`,
          attributionImpact: 'DEGRADING',
        });
      }
    }

    const baseBundle = correlateEvidence({
      serviceId: incident.serviceId,
      windowStart: clampedWindow.windowStart,
      windowEnd: clampedWindow.windowEnd,
      requestKey: input.requestIds?.[0],
      traceId: input.traceIds?.[0],
      evidence: evidenceItems,
      topology: dependencyEdges,
    });

    /** @type {Array<Record<string, unknown>>} */
    let observations = [];
    if (deps.telemetry) {
      try {
        // Live poll runs can have 100k+ request_observations — never load unbounded.
        observations = await deps.telemetry.listByRun(incident.runId, {
          serviceId: incident.serviceId,
          limit: 200,
        });
      } catch {
        observations = [];
      }
    }

    const strategyResult = runCorrelationStrategies({
      evidence: evidenceItems,
      observations,
      topology: EDGE_PATH_EDGES,
      maxRequestEdges: 150,
      proximityMs: 5_000,
    });

    const overflowMetricIds = evidenceItems
      .filter((e) => {
        const p = e.payload ?? {};
        const q = String(p.query ?? e.queryLocator?.expression ?? '');
        return /overflow|pending_request|connection_pool/i.test(q);
      })
      .map((e) => e.id);
    const proxyLogIds = evidenceItems
      .filter((e) => String(e.kind).toUpperCase() === 'LOG')
      .map((e) => e.id)
      .slice(0, 5);

    const orphans = detectOrphanClientSpans({
      evidence: evidenceItems,
      overflowMetricEvidenceIds: overflowMetricIds,
      proxyLogEvidenceIds: proxyLogIds,
      responseFlagsSupportRejection: overflowMetricIds.length > 0,
    });

    const allGaps = [
      ...identityGaps,
      ...strategyResult.gaps,
      ...orphans.map((o) => o.gap),
      ...(budget.budgetExhausted
        ? [
            {
              gapType: 'QUERY_BUDGET_EXHAUSTED',
              affectedEvidenceIds: [],
              reason: 'Investigation query budget exhausted',
              attributionImpact: /** @type {const} */ ('DEGRADING'),
            },
          ]
        : []),
      ...Object.entries(sourceAvailability)
        .filter(([, ok]) => !ok)
        .map(([name]) => ({
          gapType: 'TELEMETRY_SOURCE_UNAVAILABLE',
          affectedEvidenceIds: [],
          reason: `Telemetry source unavailable: ${name}`,
          attributionImpact: /** @type {const} */ ('DEGRADING'),
          details: { source: name },
        })),
    ];

    const allEdges = [
      ...strategyResult.edges,
      ...orphans.flatMap((o) => o.edges),
    ];

    const graph = buildEvidenceGraph({
      incidentId: incident.id,
      serviceId: incident.serviceId,
      evidence: evidenceItems,
      relationships: allEdges,
      gaps: allGaps.filter((g) => g.attributionImpact !== 'INFORMATIONAL').slice(0, 80),
      routes: input.routes ?? [],
      // Keep persisted/response graph small — large graphs made saveBundle ~15s on remote PG.
      maxNodes: Math.min(80, budget.config.maxGraphNodes ?? 80),
      maxEdges: Math.min(120, budget.config.maxGraphEdges ?? 120),
    });

    const completeness = assessEvidenceCompleteness({
      evidence: evidenceItems,
      gaps: allGaps,
      verifiedRelationships: allEdges.filter((e) => e.validationStatus === 'VERIFIED'),
      candidateAssociations: allEdges.filter((e) => e.validationStatus === 'CANDIDATE'),
      sourceAvailability,
      queryBudget: {
        executedQueries: budget.executedQueries,
        remainingQueries: budget.remainingQueries,
        budgetExhausted: budget.budgetExhausted,
      },
      plannedQueryCount: plans.length,
      requireTrace: Boolean(input.traceIds?.length),
    });

    // Persist a bounded set — sequential inserts for thousands of temporal edges hung the API.
    const edgesToPersist = allEdges
      .slice()
      .sort((a, b) => {
        const rank = (e) =>
          e.validationStatus === 'VERIFIED' ? 0 : e.validationStatus === 'MISSING' ? 1 : 2;
        return rank(a) - rank(b);
      })
      .slice(0, 150);
    const gapsToPersist = allGaps.slice(0, 100);

    await deps.investigations.saveCorrelations(
      edgesToPersist.map((edge) => ({
        investigationId,
        incidentId: incident.id,
        relationshipType: edge.relationshipType,
        sourceNodeId: edge.sourceNodeId,
        targetNodeId: edge.targetNodeId,
        correlationMethod: edge.correlationMethod,
        supportingEvidenceIds: edge.supportingEvidenceIds ?? [],
        validationStatus: edge.validationStatus,
        causalClaim: edge.causalClaim,
        details: edge.details ?? {},
      })),
    );

    await deps.investigations.saveGaps(
      gapsToPersist.map((gap) => ({
        investigationId,
        incidentId: incident.id,
        gapType: gap.gapType,
        affectedEvidenceIds: gap.affectedEvidenceIds ?? [],
        expectedRelationship: gap.expectedRelationship ?? null,
        attemptedQueryId: null,
        reason: gap.reason,
        windowStart: clampedWindow.windowStart,
        windowEnd: clampedWindow.windowEnd,
        attributionImpact: gap.attributionImpact,
        details: gap.details ?? {},
      })),
    );

    // One audit event summarizing gaps (avoid N round-trips).
    if (allGaps.length > 0) {
      await emitAudit(deps, {
        incidentId: incident.id,
        eventType: 'evidence_gap_detected',
        payload: {
          investigationId,
          gapCount: allGaps.length,
          gapTypes: [...new Set(allGaps.map((g) => g.gapType))].slice(0, 20),
        },
      });
    }

    const contract = buildEvidenceBundleContract({
      incidentId: incident.id,
      investigationId,
      scope: {
        service: incident.serviceId,
        dependency: dependencyServiceIds[0] ?? null,
        window_start: clampedWindow.windowStart,
        window_end: clampedWindow.windowEnd,
        routes: input.routes ?? [],
        merchant_id: input.merchantId ?? null,
      },
      evidence: {
        metrics: baseBundle.metrics.slice(0, 50),
        logs: baseBundle.logs.slice(0, 50),
        traces: baseBundle.traces.slice(0, 50),
        configuration_revisions: baseBundle.configRevisions.slice(0, 50),
      },
      verifiedRelationships: allEdges
        .filter((e) => e.validationStatus === 'VERIFIED')
        .slice(0, 150),
      candidateAssociations: allEdges
        .filter((e) => e.validationStatus === 'CANDIDATE')
        .slice(0, 150),
      evidenceGaps: allGaps.slice(0, 100),
      queryReferences: queryRecords.map((q) => ({
        query_id: q.id,
        signal_type: q.signalType,
        expression: q.queryExpression,
        status: q.status,
        result_count: q.resultCount,
        duration_ms: q.durationMs,
        ui_link: q.uiLink,
        evidence_ids: q.evidenceIds,
      })),
      completeness,
      queryBudget: {
        executedQueries: budget.executedQueries,
        remainingQueries: budget.remainingQueries,
        budgetExhausted: budget.budgetExhausted,
      },
      graph,
    });

    const bundleRecord = await deps.investigations.saveBundle({
      investigationId,
      incidentId: incident.id,
      version: investigation.version,
      status: completeness.status,
      scope: contract.scope,
      evidence: contract.evidence,
      verifiedRelationships: /** @type {unknown[]} */ (contract.verified_relationships),
      candidateAssociations: /** @type {unknown[]} */ (contract.candidate_associations),
      evidenceGaps: /** @type {unknown[]} */ (contract.evidence_gaps),
      queryReferences: /** @type {unknown[]} */ (contract.query_references),
      completeness: contract.completeness,
      queryBudget: contract.query_budget,
      graph: /** @type {Record<string, unknown>} */ (graph),
      evidenceIds: evidenceItems.map((e) => e.id).slice(0, 80),
      runId: incident.runId,
    });

    await deps.investigations.linkIncidentEvidence({
      runId: incident.runId,
      incidentId: incident.id,
      evidenceIds: evidenceItems.map((e) => e.id).slice(0, 80),
    });

    const updatedInvestigation = await deps.investigations.updateInvestigation({
      id: investigationId,
      status: budget.budgetExhausted ? 'BUDGET_EXHAUSTED' : 'COMPLETED',
      queryBudget: {
        executedQueries: budget.executedQueries,
        remainingQueries: budget.remainingQueries,
        budgetExhausted: budget.budgetExhausted,
        config: budget.config,
      },
      telemetryAvailability: sourceAvailability,
    });

    await emitAudit(deps, {
      incidentId: incident.id,
      eventType: 'evidence_correlated',
      payload: {
        investigationId,
        relationshipCount: allEdges.length,
        gapCount: allGaps.length,
      },
    });
    await emitAudit(deps, {
      incidentId: incident.id,
      eventType: 'evidence_bundle_created',
      payload: {
        investigationId,
        bundleId: bundleRecord.id,
        status: completeness.status,
      },
    });

    return {
      investigation: updatedInvestigation,
      bundle: bundleRecord,
      contract,
      graph,
      gaps: allGaps,
      queries: queryRecords,
      orphans,
      legacyBundle: baseBundle,
    };
  };
}

/**
 * @param {import('../ports/out/evidence-investigation-repository.js').EvidenceInvestigationRepository} repo
 * @param {string} incidentId
 */
async function nextInvestigationVersion(repo, incidentId) {
  const latest = await repo.findLatestInvestigation(incidentId);
  return (latest?.version ?? 0) + 1;
}

/**
 * @param {import('../ports/out/evidence-repository.js').EvidenceRecord} row
 */
function mapStoredEvidence(row) {
  return {
    id: row.id,
    kind: row.kind,
    serviceId: row.serviceId ?? undefined,
    observedAt: row.observedAt,
    traceId: row.traceId,
    requestKey: row.requestKey,
    spanId: row.spanId,
    payload: row.payload,
    labels: row.queryLocator,
    queryLocator: row.queryLocator,
  };
}

/**
 * @param {any} deps
 * @param {object} record
 */
async function appendEvidenceSafe(deps, record) {
  try {
    return await deps.evidence.append({
      ...record,
      traceId: record.traceId ?? null,
      spanId: record.spanId ?? null,
      requestKey: record.requestKey ?? null,
      windowStart: record.windowStart ?? null,
      windowEnd: record.windowEnd ?? null,
      contentDigest: record.contentDigest ?? null,
    });
  } catch {
    // Dedup unique violation — load existing by soft fail.
    return null;
  }
}

/**
 * @param {any} deps
 * @param {{ incidentId: string, eventType: string, payload: Record<string, unknown> }} event
 */
async function emitAudit(deps, event) {
  if (!deps.audit) return;
  try {
    await deps.audit.append({
      incidentId: event.incidentId,
      eventType: event.eventType,
      actorId: null,
      actorLabel: 'r9-evidence-correlation',
      entityType: 'evidence_investigation',
      entityId: String(event.payload.investigationId ?? event.incidentId),
      note: event.eventType,
      beforeState: null,
      afterState: event.payload,
      occurredAt: deps.clock.nowIso(),
    });
  } catch {
    // Soft-fail audit.
  }
  if (deps.outbox?.append) {
    try {
      await deps.outbox.append({
        type: event.eventType,
        payload: { incidentId: event.incidentId, ...event.payload },
        createdAt: deps.clock.nowIso(),
      });
    } catch {
      // Soft-fail outbox.
    }
  }
}

/**
 * Map planned PromQL-like expression onto MetricsQueryRequest fields.
 * @param {string} expression
 * @param {string} serviceId
 */
function parseMetricExpression(expression, serviceId) {
  const match = String(expression).match(/^([a-zA-Z_:][a-zA-Z0-9_:]*)/);
  const metricName = match?.[1] ?? 'http_requests_total';
  return {
    metricName,
    labels: { service: serviceId },
  };
}

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {string} message
 * @returns {Promise<T>}
 */
function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error(message);
        /** @type {any} */ (error).code = 'QUERY_TIMEOUT';
        reject(error);
      }, ms);
    }),
  ]);
}
