import { randomUUID } from 'node:crypto';
import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * @returns {import('../../application/ports/out/closure-repository.js').ClosureRepository}
 */
export function createInMemoryClosureRepository() {
  /** @type {import('../../application/ports/out/closure-repository.js').IncidentClosureRecord[]} */
  const records = [];

  return {
    async append(record) {
      if (records.some((r) => r.verificationId === record.verificationId)) {
        throw new ConflictError('Unique constraint violated: incident_closures_verification_id_key');
      }
      const saved = {
        ...record,
        id: record.id ?? randomUUID(),
        closedAt: record.closedAt ?? new Date().toISOString(),
      };
      records.push(saved);
      return saved;
    },
    async listByIncident(incidentId) {
      return records.filter((r) => r.incidentId === incidentId);
    },
    async findByVerification(verificationId) {
      return records.find((r) => r.verificationId === verificationId) ?? null;
    },
  };
}
