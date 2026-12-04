import { randomUUID } from 'node:crypto';
import { detectAnomaly } from '../../domain/engines/anomaly.engine.js';
import { DependencyUnavailableError } from '../../domain/errors/http-domain-error.js';

/**
 * @param {{
 *   sloEvaluations: import('../ports/out/slo-evaluation-repository.js').SloEvaluationRepository,
 *   incidents?: import('../ports/out/incident-repository.js').IncidentRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createDetectAnomaly(deps) {
  /**
   * @param {{
   *   runId: string,
   *   sloConfigId: string,
   *   serviceId: string,
   *   evaluatedAt: string,
   *   windowStart: string,
   *   windowEnd: string,
   *   objective: number,
   *   windowDays?: number,
   *   exclusionRules: string[],
   *   observations?: any[],
   *   source?: 'REQUESTS'|'METRICS',
   *   metricCounts?: import('../../domain/engines/sli.engine.js').MetricWindowCounts,
   *   assumptions?: Record<string, unknown>,
   *   telemetrySpanSeconds?: number,
   *   tiers?: import('../../domain/engines/burn-rate.engine.js').BurnTierConfig[],
   *   persist?: boolean,
   *   openIncidentOnDetect?: boolean,
   * }} input
   */
  return async function detectAnomalyUseCase(input) {
    if (!deps.sloEvaluations) {
      throw new DependencyUnavailableError('SLO evaluation store unavailable');
    }

    const result = detectAnomaly({
      serviceId: input.serviceId,
      evaluatedAt: input.evaluatedAt,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      objective: input.objective,
      windowDays: input.windowDays,
      exclusionRules: input.exclusionRules,
      observations: input.observations,
      source: input.source,
      metricCounts: input.metricCounts,
      assumptions: input.assumptions,
      telemetrySpanSeconds: input.telemetrySpanSeconds,
      tiers: input.tiers,
    });

    /** @type {string|null} */
    let incidentId = null;

    if (input.persist !== false) {
      await deps.sloEvaluations.saveSliEvaluation({
        runId: input.runId,
        sloConfigId: input.sloConfigId,
        windowStart: result.sli.windowStart,
        windowEnd: result.sli.windowEnd,
        source: result.sli.source,
        coverage: result.sli.coverage,
        observedCount: result.sli.observedCount,
        eligibleCount: result.sli.eligibleCount,
        successCount: result.sli.successCount,
        failureCount: result.sli.failureCount,
        rawErrorRate: result.sli.rawErrorRate,
        sli: result.sli.sli,
        burnRate: result.sli.burnRate,
        exclusions: result.sli.exclusions,
        counterfactuals: result.sli.counterfactuals,
        assumptions: {
          ...result.sli.assumptions,
          anomalySignals: result.signals,
        },
      });

      await deps.sloEvaluations.saveErrorBudgetSnapshot({
        runId: input.runId,
        sloConfigId: input.sloConfigId,
        windowStart: result.budget.windowStart,
        windowEnd: result.budget.windowEnd,
        basis: result.budget.basis,
        eligibleRequests: result.budget.eligibleRequests,
        allowedFailures: result.budget.allowedFailures,
        consumedFailures: result.budget.consumedFailures,
        assumptions: result.budget.assumptions,
      });

      for (const tier of result.burn.tiers) {
        await deps.sloEvaluations.saveBurnEvaluation({
          runId: input.runId,
          sloConfigId: input.sloConfigId,
          tier: tier.tier,
          evaluatedAt: input.evaluatedAt,
          longEvaluationId: null,
          shortEvaluationId: null,
          decision: tier.decision,
          reason: tier.reason,
        });
      }

      if (
        input.openIncidentOnDetect &&
        result.anomalyDetected &&
        deps.incidents &&
        result.sli.userVisibleSli
      ) {
        const fingerprint = `slo-anomaly:${input.serviceId}:${result.signals
          .map((s) => s.code)
          .sort()
          .join(',')}`;
        const existing = await deps.incidents.findOpenByFingerprint(
          input.runId,
          fingerprint,
        );
        if (!existing) {
          const incident = await deps.incidents.save({
            id: cryptoRandomId(),
            runId: input.runId,
            serviceId: input.serviceId,
            summary: `SLO anomaly detected on ${input.serviceId}`,
            fingerprint,
            category: 'UNKNOWN',
            severity: 'UNATTRIBUTED',
            severityReason: 'Pending impact evaluation',
            status: 'DETECTED',
            decisionStatus: 'PENDING',
            recurrenceOf: null,
            detectedAt: input.evaluatedAt,
            updatedAt: input.evaluatedAt,
            statusEnteredAt: input.evaluatedAt,
            version: 1,
          });
          incidentId = incident.id;
        } else {
          incidentId = existing.id;
        }
      }

      if (deps.audit) {
        await deps.audit.append({
          incidentId,
          eventType: 'anomaly.detected',
          actorId: null,
          actorLabel: 'slo-engine',
          entityType: 'anomaly',
          entityId: input.serviceId,
          note: result.anomalyDetected
            ? `Anomaly signals: ${result.signals.map((s) => s.code).join(', ')}`
            : 'No anomaly signals',
          beforeState: null,
          afterState: { signals: result.signals, anomalyDetected: result.anomalyDetected },
        });
      }
    }

    return {
      result,
      incidentId,
      evaluatedAt: deps.clock.nowIso(),
    };
  };
}

function cryptoRandomId() {
  return randomUUID();
}
