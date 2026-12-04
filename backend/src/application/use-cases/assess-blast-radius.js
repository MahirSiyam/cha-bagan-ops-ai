import { randomUUID } from 'node:crypto';
import { assessBlastRadius } from '../../domain/engines/blast-radius.engine.js';
import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';

/**
 * AssessBlastRadius — deterministic impact scoping from observations + attribution.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   telemetry: import('../ports/out/telemetry-repository.js').TelemetryRepository,
 *   attributions?: import('../ports/out/attribution-repository.js').AttributionRepository | null,
 *   evidence?: import('../ports/out/evidence-repository.js').EvidenceRepository | null,
 *   blastRadius: import('../ports/out/blast-radius-repository.js').BlastRadiusRepository,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createAssessBlastRadius(deps) {
  /**
   * @param {{
   *   incidentId: string,
   *   observations?: import('../../domain/engines/blast-radius.engine.js').BlastRadiusObservation[],
   *   evidenceIds?: string[],
   *   persist?: boolean,
   * }} input
   */
  return async function assessBlastRadiusUseCase(input) {
    if (!deps.incidents) {
      throw new DependencyUnavailableError('Incident store unavailable');
    }
    if (!deps.blastRadius) {
      throw new DependencyUnavailableError('Blast-radius store unavailable');
    }

    const incident = await deps.incidents.findById(input.incidentId);
    if (!incident) {
      throw new NotFoundError(`Incident ${input.incidentId} not found`);
    }

    let observations = input.observations ?? [];
    if (!observations.length && deps.telemetry) {
      const rows = await deps.telemetry.listByRun(incident.runId, {
        serviceId: undefined,
      });
      observations = rows.map(mapObservation);
    }

    /** @type {import('../../domain/engines/blast-radius.engine.js').BlastRadiusAttribution|null} */
    let attribution = null;
    if (deps.attributions) {
      const list = await deps.attributions.listByIncident(incident.id);
      const preferred =
        list.find((a) => a.status === 'CONFIRMED') ??
        list.find((a) => a.status === 'PROPOSED') ??
        null;
      if (preferred) {
        attribution = {
          causalServiceId: preferred.causalServiceId,
          causalComponent: preferred.causalComponent,
          causeType: preferred.causeType,
          status: preferred.status,
        };
      }
    }

    /** @type {string[]} */
    let evidenceIds = input.evidenceIds ?? [];
    /** @type {string[]} */
    let evidenceServiceIds = [];
    if (deps.evidence) {
      const evidence = await deps.evidence.listByRun(incident.runId);
      if (!evidenceIds.length) {
        evidenceIds = evidence.map((e) => e.id);
      }
      evidenceServiceIds = evidence
        .map((e) => e.serviceId)
        .filter((id) => typeof id === 'string' && id.length > 0);
    }

    const result = assessBlastRadius({
      symptomaticServiceId: incident.serviceId,
      observations,
      attribution,
      evidenceServiceIds,
      evidenceIds,
    });

    /** @type {import('../ports/out/blast-radius-repository.js').BlastRadiusAssessmentRecord|null} */
    let assessment = null;
    if (input.persist !== false) {
      assessment = await deps.blastRadius.save({
        id: randomUUID(),
        incidentId: incident.id,
        internalErrorRate: result.internalErrorRate,
        userErrorRate: result.userVisibleErrorRate,
        userFailedRequests: result.userFailedRequests,
        totalAttempts: result.amplification.totalAttempts,
        retryAttempts: result.amplification.retryAttempts,
        failedAttempts: result.amplification.failedAttempts,
        attemptsPerFailedRequest: result.amplification.attemptsPerFailedRequest,
        loadAmplification: result.amplification.loadAmplification,
        affectedServices: result.affectedServices,
        affectedRoutes: result.affectedRoutes,
        affectedPods: result.affectedPods,
        affectedJourneys: result.affectedJourneys,
        counterEvidence: result.counterEvidence,
        reason: result.reason,
        calculationBasis: result.calculationBasis,
        inputEvidenceIds: result.inputEvidenceIds,
        severitySnapshot: null,
      });

      if (deps.audit) {
        await deps.audit.append({
          incidentId: incident.id,
          eventType: 'blast_radius.assessed',
          actorId: null,
          actorLabel: 'blast-radius-engine',
          entityType: 'blast_radius_assessment',
          entityId: assessment.id,
          note: result.reason,
          beforeState: null,
          afterState: {
            assessmentId: assessment.id,
            amplification: result.amplification,
            affectedServices: result.affectedServices,
            calculationBasis: result.calculationBasis,
            inputEvidenceIds: result.inputEvidenceIds,
          },
        });
      }
    }

    return {
      incidentId: incident.id,
      assessment,
      result,
      assessedAt: deps.clock.nowIso(),
    };
  };
}

/**
 * @param {Record<string, unknown>} row
 * @returns {import('../../domain/engines/blast-radius.engine.js').BlastRadiusObservation}
 */
function mapObservation(row) {
  const raw = /** @type {Record<string, unknown>} */ (row.raw ?? {});
  return {
    id: row.id ? String(row.id) : undefined,
    serviceId: String(row.serviceId),
    route: row.route ? String(row.route) : raw.route ? String(raw.route) : undefined,
    pod: raw.pod ? String(raw.pod) : undefined,
    journey: raw.journey ? String(raw.journey) : undefined,
    requestKey: row.requestKey == null ? undefined : String(row.requestKey),
    attemptNumber: row.attemptNumber == null ? 1 : Number(row.attemptNumber),
    outcome: row.outcome ? String(row.outcome) : undefined,
    onEdgePath: Boolean(row.onEdgePath),
    meshRejected: Boolean(row.meshRejected),
    isCanary: Boolean(row.isCanary),
    callerServiceId: raw.callerServiceId
      ? String(raw.callerServiceId)
      : undefined,
    calleeServiceId: raw.calleeServiceId
      ? String(raw.calleeServiceId)
      : undefined,
    traceId: row.traceId == null ? undefined : String(row.traceId),
  };
}
