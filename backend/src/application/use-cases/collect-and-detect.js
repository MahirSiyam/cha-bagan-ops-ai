/**
 * CollectAndDetect — ingest telemetry, then immediately run deterministic detection when
 * new request observations were stored. This is the "detect on time" path: an error that
 * is pushed (HTTP collect) or polled is evaluated in the same call.
 *
 * Detection failures never fail ingestion (history stays readable).
 *
 * @param {{
 *   collectObservations: (input: any) => Promise<any>,
 *   detectForRun: (input: any) => Promise<any>,
 * }} deps
 */
export function createCollectAndDetect(deps) {
  /**
   * @param {{ runId: string, serviceId: string, from: string, to: string,
   *           observations?: Array<Record<string, unknown>>, detect?: boolean }} input
   */
  return async function collectAndDetect(input) {
    const { detect, ...collectInput } = input;
    const collection = await deps.collectObservations(collectInput);

    if (detect === false || !(collection.observationsStored > 0)) {
      return { ...collection, detection: null, detectedIncidents: [] };
    }

    try {
      const detection = await deps.detectForRun({ runId: input.runId, serviceId: input.serviceId });
      return { ...collection, detection, detectedIncidents: detection.detectedIncidents };
    } catch (error) {
      return {
        ...collection,
        detection: { error: error instanceof Error ? error.message : String(error) },
        detectedIncidents: [],
      };
    }
  };
}
