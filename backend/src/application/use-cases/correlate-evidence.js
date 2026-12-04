import { EDGE_PATH_EDGES } from '../../domain/value-objects/service-topology.js';
import { correlateEvidence } from '../../domain/engines/evidence-correlation.engine.js';
import { DependencyUnavailableError } from '../../domain/errors/http-domain-error.js';

/**
 * CorrelateEvidence — retrieve + correlate metrics/logs/traces/config/controller/topology.
 *
 * @param {{
 *   evidence: import('../ports/out/evidence-repository.js').EvidenceRepository,
 *   telemetry?: import('../ports/out/telemetry-repository.js').TelemetryRepository | null,
 *   changeEvent?: import('../ports/out/change-event.js').ChangeEvent | null,
 * }} deps
 */
export function createCorrelateEvidence(deps) {
  /**
   * @param {{
   *   runId: string,
   *   serviceId: string,
   *   windowStart: string,
   *   windowEnd: string,
   *   requestKey?: string,
   *   traceId?: string,
   *   evidence?: import('../../domain/engines/evidence-correlation.engine.js').EvidenceItem[],
   * }} input
   */
  return async function correlateEvidenceUseCase(input) {
    if (!deps.evidence) {
      throw new DependencyUnavailableError('Evidence store unavailable');
    }

    const stored = input.evidence
      ? input.evidence
      : (await deps.evidence.listByRun(input.runId, { serviceId: input.serviceId })).map(
          (row) => ({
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
          }),
        );

    /** @type {Array<Record<string, unknown>>} */
    let configRevisions = [];
    if (deps.changeEvent) {
      try {
        const changes = await deps.changeEvent.listChanges({
          service: input.serviceId,
          runId: input.runId,
          from: input.windowStart,
          to: input.windowEnd,
        });
        configRevisions = (changes ?? []).map((change, index) => ({
          id: String(change.id ?? change.evidenceId ?? `change-${index}`),
          serviceId: change.serviceId ?? input.serviceId,
          committedAt: change.committedAt ?? change.timestamp ?? input.windowEnd,
          commitSha: change.commitSha ?? change.sha,
          author: change.author,
          objectKind: change.objectKind,
          objectName: change.objectName,
          diff: change.diff ?? change.changes,
          ...change,
        }));
      } catch {
        // Soft-fail change retrieval; correlation continues with stored evidence.
      }
    }

    /** @type {Array<Record<string, unknown>>} */
    let observations = [];
    if (deps.telemetry) {
      try {
        observations = await deps.telemetry.listByRun(input.runId, {
          serviceId: input.serviceId,
        });
      } catch {
        observations = [];
      }
    }

    const bundle = correlateEvidence({
      serviceId: input.serviceId,
      windowStart: input.windowStart,
      windowEnd: input.windowEnd,
      requestKey: input.requestKey,
      traceId: input.traceId,
      evidence: stored,
      observations,
      configRevisions,
      topology: [...EDGE_PATH_EDGES],
    });

    return { bundle };
  };
}
