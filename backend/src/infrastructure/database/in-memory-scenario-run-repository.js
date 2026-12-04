/**
 * @returns {import('../../application/ports/out/scenario-run-repository.js').ScenarioRunRepository}
 */
export function createInMemoryScenarioRunRepository() {
  /** @type {Map<string, import('../../application/ports/out/scenario-run-repository.js').ScenarioRun>} */
  const store = new Map();
  let seq = 0;

  return {
    async create(run) {
      const id = run.id ?? `run-${++seq}`;
      const saved = {
        id,
        scenarioCode: run.scenarioCode ?? null,
        source: run.source,
        fixtureVersion: run.fixtureVersion ?? null,
        fixtureDigest: run.fixtureDigest ?? null,
        simulatedNow: run.simulatedNow ?? null,
        startedAt: run.startedAt ?? new Date().toISOString(),
        endedAt: run.endedAt ?? null,
        status: run.status,
        assumptions: run.assumptions ?? {},
      };
      store.set(id, saved);
      return saved;
    },
    async findLatestLive() {
      const live = [...store.values()].filter((r) => r.source === 'LIVE' && r.status === 'RUNNING');
      live.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
      return live[0] ?? null;
    },
    async findById(id) {
      return store.get(id) ?? null;
    },
    async update(id, patch) {
      const current = store.get(id);
      if (!current) {
        throw new Error(`Scenario run not found: ${id}`);
      }
      const next = {
        ...current,
        ...patch,
        assumptions: patch.assumptions ?? current.assumptions,
      };
      store.set(id, next);
      return next;
    },
  };
}
