import { determineSeverity } from '../../domain/engines/severity.engine.js';
import { createSeverityChangedEvent } from '../../domain/events/severity-changed.event.js';
import {
  DependencyUnavailableError,
  NotFoundError,
} from '../../domain/errors/http-domain-error.js';
import { createAssessBlastRadius } from './assess-blast-radius.js';

/**
 * DetermineSeverity — challenge labels from blast radius + R1 burn evaluation.
 * Emits domain event when severity changes. Never uses LLM opinion.
 *
 * @param {{
 *   incidents: import('../ports/out/incident-repository.js').IncidentRepository,
 *   telemetry: import('../ports/out/telemetry-repository.js').TelemetryRepository,
 *   attributions?: import('../ports/out/attribution-repository.js').AttributionRepository | null,
 *   evidence?: import('../ports/out/evidence-repository.js').EvidenceRepository | null,
 *   blastRadius: import('../ports/out/blast-radius-repository.js').BlastRadiusRepository,
 *   sloEvaluations?: import('../ports/out/slo-evaluation-repository.js').SloEvaluationRepository | null,
 *   audit?: import('../ports/out/audit-store.js').AuditStore | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createDetermineSeverity(deps) {
  const assess = createAssessBlastRadius(deps);

  /**
   * @param {{
   *   incidentId: string,
   *   observations?: import('../../domain/engines/blast-radius.engine.js').BlastRadiusObservation[],
   *   burnEvaluation?: { anyFired?: boolean, tiers?: Array<{ tier: number, decision: string }> }|null,
   *   hasConfigAnomaly?: boolean,
   *   hasHealthAnomaly?: boolean,
   *   assessmentId?: string,
   *   persist?: boolean,
   * }} input
   */
  return async function determineSeverityUseCase(input) {
    if (!deps.incidents) {
      throw new DependencyUnavailableError('Incident store unavailable');
    }

    const incident = await deps.incidents.findById(input.incidentId);
    if (!incident) {
      throw new NotFoundError(`Incident ${input.incidentId} not found`);
    }

    const assessed = await assess({
      incidentId: input.incidentId,
      observations: input.observations,
      persist: input.persist !== false,
    });

    /** @type {{ status?: string|null, causeType?: string|null, causalServiceId?: string|null }|null} */
    let attribution = null;
    if (deps.attributions) {
      const list = await deps.attributions.listByIncident(incident.id);
      const preferred =
        list.find((a) => a.status === 'CONFIRMED') ??
        list.find((a) => a.status === 'PROPOSED') ??
        null;
      if (preferred) {
        attribution = {
          status: preferred.status,
          causeType: preferred.causeType,
          causalServiceId: preferred.causalServiceId,
        };
      }
    }

    let burnEvaluation = input.burnEvaluation ?? null;
    if (!burnEvaluation && deps.sloEvaluations) {
      try {
        const sliRows = await deps.sloEvaluations.listSliByRun(incident.runId);
        const firedFromAssumptions = (sliRows ?? []).some((row) => {
          const signals = /** @type {any} */ (row.assumptions)?.anomalySignals;
          return (
            Array.isArray(signals) &&
            signals.some(
              (s) =>
                String(s.code ?? '').includes('BURN') ||
                String(s.severity ?? '') === 'CRITICAL',
            )
          );
        });
        const highBurn = (sliRows ?? []).some(
          (row) => row.burnRate != null && Number(row.burnRate) >= 1,
        );
        burnEvaluation = {
          anyFired: firedFromAssumptions || highBurn,
          tiers: [],
        };
      } catch {
        burnEvaluation = { anyFired: false, tiers: [] };
      }
    }

    const severityResult = determineSeverity({
      blastRadius: assessed.result,
      burnEvaluation,
      attribution,
      hasConfigAnomaly: input.hasConfigAnomaly,
      hasHealthAnomaly: input.hasHealthAnomaly,
    });

    const previousSeverity = incident.severity;
    /** @type {import('../../domain/events/severity-changed.event.js').SeverityChangedEvent|null} */
    let severityChangedEvent = null;

    if (input.persist !== false) {
      if (assessed.assessment && deps.blastRadius) {
        await deps.blastRadius.save({
          ...assessed.assessment,
          severitySnapshot: {
            severity: severityResult.severity,
            severityReason: severityResult.severityReason,
            impact: severityResult.impact,
            basis: severityResult.basis,
          },
          reason: `${assessed.result.reason} | severity=${severityResult.severity}: ${severityResult.severityReason}`,
        });
      }

      if (previousSeverity !== severityResult.severity) {
        await deps.incidents.save({
          ...incident,
          severity: severityResult.severity,
          severityReason: severityResult.severityReason,
          updatedAt: deps.clock.nowIso(),
          version: incident.version + 1,
        });

        severityChangedEvent = createSeverityChangedEvent({
          incidentId: incident.id,
          previousSeverity,
          severity: severityResult.severity,
          severityReason: severityResult.severityReason,
          impact: severityResult.impact,
          occurredAt: deps.clock.nowIso(),
          assessmentId: assessed.assessment?.id ?? null,
        });

        if (deps.audit) {
          await deps.audit.append({
            incidentId: incident.id,
            eventType: severityChangedEvent.type,
            actorId: null,
            actorLabel: 'severity-engine',
            entityType: 'incident',
            entityId: incident.id,
            note: severityResult.severityReason,
            beforeState: { severity: previousSeverity },
            afterState: severityChangedEvent,
          });
        }
      } else if (incident.severityReason !== severityResult.severityReason) {
        await deps.incidents.save({
          ...incident,
          severityReason: severityResult.severityReason,
          updatedAt: deps.clock.nowIso(),
          version: incident.version + 1,
        });
      }
    }

    return {
      incidentId: incident.id,
      previousSeverity,
      ...severityResult,
      blastRadius: assessed.result,
      assessment: assessed.assessment,
      severityChangedEvent,
      determinedAt: deps.clock.nowIso(),
    };
  };
}
