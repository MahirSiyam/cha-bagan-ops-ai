import { correlateTelemetry } from '../../domain/engines/telemetry-correlation.engine.js';

/**
 * CorrelateTelemetry — decide how Prometheus aggregates and Loki request logs combine.
 *
 * Metrics are authoritative for volume and rates; logs add classification context and are
 * de-duplicated so one failure is never counted twice. A logs-only SLI is refused unless
 * explicitly enabled and the logs prove the denominator. Pure orchestration over the domain
 * correlation engine; no I/O.
 *
 * @param {{ allowLogOnly?: boolean }} [options]
 */
export function createCorrelateTelemetry(options = {}) {
  /**
   * @param {{
   *   aggregate: import('../../domain/engines/aggregate-telemetry.engine.js').AggregateEvaluation|null,
   *   observations: Array<Record<string, any>>,
   *   exclusionRules: string[],
   * }} input
   */
  return function correlate(input) {
    return correlateTelemetry({
      aggregate: input.aggregate,
      observations: input.observations,
      exclusionRules: input.exclusionRules,
      allowLogOnly: options.allowLogOnly === true,
    });
  };
}
