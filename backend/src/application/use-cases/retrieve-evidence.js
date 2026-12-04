import { formatBst } from '../../domain/value-objects/time.js';

/**
 * Retrieve stored evidence / observations. Independent of live telemetry health.
 *
 * @param {{
 *   evidence: import('../ports/out/evidence-repository.js').EvidenceRepository,
 *   telemetry: import('../ports/out/telemetry-repository.js').TelemetryRepository,
 *   scenarioRuns?: import('../ports/out/scenario-run-repository.js').ScenarioRunRepository | null,
 * }} deps
 */
export function createRetrieveEvidence(deps) {
  /**
   * @param {{
   *   runId: string,
   *   kind?: string,
   *   serviceId?: string,
   *   includeObservations?: boolean,
   * }} input
   */
  return async function retrieveEvidence(input) {
    /** @type {import('../ports/out/scenario-run-repository.js').ScenarioRun | null} */
    let run = null;
    if (deps.scenarioRuns) {
      run = await deps.scenarioRuns.findById(input.runId);
    }

    const evidence = await deps.evidence.listByRun(input.runId, {
      kind: input.kind,
      serviceId: input.serviceId,
    });

    const observations = input.includeObservations
      ? await deps.telemetry.listByRun(input.runId, { serviceId: input.serviceId })
      : [];

    return {
      runId: input.runId,
      run,
      evidence: evidence.map((item) => ({
        ...item,
        observedAtBst: formatBst(item.observedAt),
      })),
      observations: observations.map((item) => ({
        ...item,
        observedAtBst: formatBst(item.observedAt),
      })),
    };
  };
}
