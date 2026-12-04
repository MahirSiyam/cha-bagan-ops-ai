import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * @returns {import('../../application/ports/out/telemetry-repository.js').TelemetryRepository}
 */
export function createInMemoryTelemetryRepository() {
  /** @type {Map<string, import('../../application/ports/out/telemetry-repository.js').RequestObservation>} */
  const store = new Map();
  let seq = 0;

  return {
    async appendObservation(observation) {
      const key = `${observation.runId}::${observation.observationKey}`;
      if (store.has(key)) {
        throw new ConflictError('Unique constraint violated: request_observations_run_id_observation_key_key');
      }
      const saved = {
        ...observation,
        id: observation.id ?? `obs-${++seq}`,
      };
      store.set(key, saved);
      return saved;
    },
    async appendObservations(observations) {
      let inserted = 0;
      let duplicates = 0;
      for (const observation of observations) {
        try {
          await this.appendObservation(observation);
          inserted += 1;
        } catch (error) {
          if (error instanceof ConflictError) duplicates += 1;
          else throw error;
        }
      }
      return { inserted, duplicates };
    },
    async findByKey(runId, observationKey) {
      return store.get(`${runId}::${observationKey}`) ?? null;
    },
    async listByRun(runId, filter = {}) {
      return [...store.values()].filter((item) => {
        if (item.runId !== runId) return false;
        if (filter.serviceId && item.serviceId !== filter.serviceId) return false;
        return true;
      });
    },
  };
}
