/**
 * DetectIncidents — telemetry-driven detection input port for aggregate (Prometheus) and
 * correlated request-log evidence. It calls the EXISTING deterministic detection use case
 * (SLI / burn rate / error budget / anomaly engines and incident deduplication); it adds no
 * new thresholds and no new exclusion rules.
 *
 * Insufficient evidence never opens an incident; it is returned explicitly so the caller
 * can record it.
 *
 * @param {{
 *   detectAnomaly: (input: any) => Promise<{ result: any, incidentId: string|null, incidentCreated: boolean, recurrenceOf: string|null, sliEvaluationId: string|null }>,
 *   minEligibleRequests?: number,
 * }} deps
 */
export function createDetectIncidents(deps) {
  /**
   * @param {{
   *   runId: string,
   *   serviceId: string,
   *   config: import('../ports/out/slo-config-repository.js').SloConfig,
   *   window: { from: string, to: string },
   *   aggregate: import('../../domain/engines/aggregate-telemetry.engine.js').AggregateEvaluation|null,
   *   countsByWindowSeconds?: Record<number, import('../../domain/engines/sli.engine.js').MetricWindowCounts>,
   *   coverageSeconds: number,
   *   correlation: import('../../domain/engines/telemetry-correlation.engine.js').CorrelationResult,
   *   bucketKey: string,
   *   detectionContext?: { evidenceIds?: string[], sourceRefs?: Record<string, unknown> },
   * }} input
   * @returns {Promise<{
   *   outcome: 'EVALUATED'|'INSUFFICIENT_EVIDENCE',
   *   insufficient: null|{ code: string, reasons: string[] },
   *   anomalyDetected: boolean,
   *   incidentWorthy: boolean,
   *   notWorthyReason: string|null,
   *   signals: string[],
   *   source: 'METRICS'|'REQUESTS'|null,
   *   incidentId: string|null,
   *   incidentCreated: boolean,
   *   recurrenceOf: string|null,
   *   sliEvaluationId: string|null,
   *   sli: number|null,
   *   eligibleCount: number,
   *   failureCount: number,
   * }>}
   */
  return async function detectIncidents(input) {
    const { correlation, config } = input;

    if (correlation.source === 'NONE') {
      return {
        outcome: 'INSUFFICIENT_EVIDENCE',
        insufficient: correlation.insufficient,
        anomalyDetected: false,
        incidentWorthy: false,
        notWorthyReason: correlation.insufficient?.code ?? 'INSUFFICIENT_EVIDENCE',
        signals: [],
        source: null,
        incidentId: null,
        incidentCreated: false,
        recurrenceOf: null,
        sliEvaluationId: null,
        sli: null,
        eligibleCount: 0,
        failureCount: 0,
      };
    }

    const windowStartMs = Date.parse(input.window.from);
    const windowEndMs = Date.parse(input.window.to);

    const base = {
      runId: input.runId,
      sloConfigId: config.id,
      serviceId: input.serviceId,
      evaluatedAt: input.window.to,
      windowStart: input.window.from,
      windowEnd: input.window.to,
      objective: config.objective,
      windowDays: config.windowDays,
      exclusionRules: /** @type {string[]} */ (config.exclusionRules),
      tiers: config.burnTiers,
      telemetrySpanSeconds: input.coverageSeconds,
      persist: true,
      openIncidentOnDetect: true,
      minEligibleRequests: deps.minEligibleRequests,
      bucketKey: input.bucketKey,
      auditEveryEvaluation: false,
      detectionContext: input.detectionContext,
    };

    const detection =
      correlation.source === 'METRICS'
        ? await deps.detectAnomaly({
            ...base,
            source: 'METRICS',
            metricCounts: input.aggregate?.metricCounts,
            metricCountsByWindowSeconds: input.countsByWindowSeconds,
            assumptions: {
              telemetrySource: 'prometheus',
              ...(input.aggregate?.assumptions ?? {}),
            },
          })
        : await deps.detectAnomaly({
            ...base,
            source: 'REQUESTS',
            observations: correlation.observations.filter((o) => {
              const t = Date.parse(o.observedAt);
              return t >= windowStartMs && t <= windowEndMs;
            }),
            assumptions: { telemetrySource: 'loki-only' },
          });

    const r = detection.result;
    return {
      outcome: 'EVALUATED',
      insufficient: null,
      anomalyDetected: r.anomalyDetected,
      incidentWorthy: r.incidentWorthy,
      notWorthyReason: r.notWorthyReason,
      signals: r.signals.map((/** @type {{ code: string }} */ s) => s.code),
      source: r.sli.source,
      incidentId: detection.incidentId,
      incidentCreated: detection.incidentCreated,
      recurrenceOf: detection.recurrenceOf,
      sliEvaluationId: detection.sliEvaluationId,
      sli: r.sli.sli,
      eligibleCount: r.sli.eligibleCount,
      failureCount: r.sli.failureCount,
    };
  };
}
