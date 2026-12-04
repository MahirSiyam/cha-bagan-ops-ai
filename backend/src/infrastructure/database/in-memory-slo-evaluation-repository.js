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
      if (record.bucketKey) {
        const i = sli.findIndex(
          (x) =>
            x.runId === record.runId &&
            x.sloConfigId === record.sloConfigId &&
            x.source === record.source &&
            x.bucketKey === record.bucketKey,
        );
        if (i >= 0) {
          sli[i] = { ...record, id: sli[i].id };
          return /** @type {any} */ (sli[i]);
        }
      }
      const saved = { ...record, id: record.id ?? `sli-${++seq}` };
      sli.push(saved);
      return /** @type {any} */ (saved);
    },
    async saveBurnEvaluation(record) {
      if (record.bucketKey) {
        const i = burns.findIndex(
          (x) =>
            x.runId === record.runId &&
            x.sloConfigId === record.sloConfigId &&
            x.tier === record.tier &&
            x.bucketKey === record.bucketKey,
        );
        if (i >= 0) {
          burns[i] = { ...record, id: burns[i].id };
          return /** @type {any} */ (burns[i]);
        }
      }
      const saved = { ...record, id: record.id ?? `burn-${++seq}` };
      burns.push(saved);
      return /** @type {any} */ (saved);
    },
    async saveErrorBudgetSnapshot(record) {
      if (record.bucketKey) {
        const i = budgets.findIndex(
          (x) =>
            x.runId === record.runId &&
            x.sloConfigId === record.sloConfigId &&
            x.bucketKey === record.bucketKey,
        );
        if (i >= 0) {
          budgets[i] = { ...record, id: budgets[i].id };
          return /** @type {any} */ (budgets[i]);
        }
      }
      const saved = { ...record, id: record.id ?? `budget-${++seq}` };
      budgets.push(saved);
      return /** @type {any} */ (saved);
    },
    async listSliPage(runId, page = {}) {
      const limit = Math.min(Math.max(page.limit ?? 50, 1), 500);
      const all = sli
        .filter((x) => x.runId === runId)
        .filter((x) => !page.before || Date.parse(x.windowEnd) < Date.parse(page.before))
        .sort((a, b) => Date.parse(b.windowEnd) - Date.parse(a.windowEnd));
      const items = all.slice(0, limit);
      return {
        items: /** @type {any} */ (items),
        nextCursor: all.length > limit ? items[items.length - 1].windowEnd : null,
      };
    },
    /** test helper */
    _counts() {
      return { sli: sli.length, burns: burns.length, budgets: budgets.length };
    },
    async listSliByRun(runId) {
      return sli.filter((item) => item.runId === runId);
    },
  };
}
