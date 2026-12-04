import { randomUUID } from 'node:crypto';

/**
 * @returns {import('../../application/ports/out/approval-repository.js').ApprovalRepository}
 */
export function createInMemoryApprovalRepository() {
  /** @type {import('../../application/ports/out/approval-repository.js').ApprovalRecord[]} */
  const records = [];

  return {
    async append(record) {
      const saved = {
        ...record,
        id: record.id ?? randomUUID(),
        decidedAt: record.decidedAt ?? new Date().toISOString(),
      };
      records.push(saved);
      return saved;
    },
    async listByAction(actionId) {
      return records
        .filter((r) => r.actionId === actionId)
        .sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt)));
    },
  };
}
