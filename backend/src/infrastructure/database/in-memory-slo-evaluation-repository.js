/**
 * @returns {import('../../application/ports/out/slo-evaluation-repository.js').SloEvaluationRepository}
 */
export function createInMemorySloEvaluationRepository() {
  /** @type {import('../../application/ports/out/slo-evaluation-repository.js').SliEvaluationRecord[]} */
  const sli = [];
  /** @type {import('../../application/ports/out/slo-evaluation-repository.js').BurnEvaluationRecord[]} */
  const burns = [];
  /** @type {import('../../application/ports/out/slo-evaluation-repository.js').ErrorBudgetSnapshotRecord[]} */
  const budgets = [];
  let seq = 0;

  return {
    async saveSliEvaluation(record) {
      const saved = { ...record, id: record.id ?? `sli-${++seq}` };
      sli.push(saved);
      return /** @type {any} */ (saved);
    },
    async saveBurnEvaluation(record) {
      const saved = { ...record, id: record.id ?? `burn-${++seq}` };
      burns.push(saved);
      return /** @type {any} */ (saved);
    },
    async saveErrorBudgetSnapshot(record) {
      const saved = { ...record, id: record.id ?? `budget-${++seq}` };
      budgets.push(saved);
      return /** @type {any} */ (saved);
    },
    async listSliByRun(runId) {
      return sli.filter((item) => item.runId === runId);
    },
  };
}
