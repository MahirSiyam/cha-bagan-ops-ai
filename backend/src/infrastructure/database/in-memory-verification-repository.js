import { randomUUID } from 'node:crypto';

/**
 * @returns {import('../../application/ports/out/verification-repository.js').VerificationRepository}
 */
export function createInMemoryVerificationRepository() {
  /** @type {import('../../application/ports/out/verification-repository.js').VerificationRecord[]} */
  const records = [];

  return {
    async append(record) {
      const saved = {
        ...record,
        id: record.id ?? randomUUID(),
        verifiedAt: record.verifiedAt ?? new Date().toISOString(),
      };
      records.push(saved);
      return saved;
    },
    async listByIncident(incidentId) {
      return records
        .filter((r) => r.incidentId === incidentId)
        .sort((a, b) => String(a.verifiedAt).localeCompare(String(b.verifiedAt)));
    },
  };
}
