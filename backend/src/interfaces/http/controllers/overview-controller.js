/**
 * Dashboard overview — soft-fail aggregations only; no fabricated metrics.
 *
 * @param {{
 *   listIncidents: (filter?: object) => Promise<unknown>,
 *   listServices: (input: { accessToken: string }) => Promise<unknown>,
 *   checkDatabase: () => Promise<{ ok: boolean, detail: string }>,
 *   requireDatabase: boolean,
 *   clock: import('../../../application/ports/out/clock.js').Clock,
 * }} deps
 */
export function createOverviewController(deps) {
  /**
   * @param {() => Promise<unknown>} fn
   * @param {unknown} fallback
   */
  async function soft(fn, fallback) {
    try {
      return await fn();
    } catch {
      return fallback;
    }
  }

  return {
    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async get(req, res) {
      const accessToken = /** @type {any} */ (req).accessToken ?? '';

      const [incidentsResult, servicesResult, databaseCheck] = await Promise.all([
        soft(() => deps.listIncidents({}), {
          incidents: [],
          liveTelemetryRequired: false,
          readableWhenMonitoredServiceDown: true,
        }),
        soft(() => deps.listServices({ accessToken }), {
          services: [],
          dependencies: [],
        }),
        soft(() => deps.checkDatabase(), { ok: false, detail: 'unavailable' }),
      ]);

      const incidentsPayload =
        incidentsResult &&
        typeof incidentsResult === 'object' &&
        'incidents' in /** @type {object} */ (incidentsResult)
          ? incidentsResult
          : { incidents: [], liveTelemetryRequired: false };

      const servicesPayload =
        servicesResult &&
        typeof servicesResult === 'object' &&
        'services' in /** @type {object} */ (servicesResult)
          ? servicesResult
          : { services: [], dependencies: [] };

      const ready = deps.requireDatabase ? databaseCheck.ok : true;

      res.status(200).json({
        checkedAt: deps.clock.nowIso(),
        incidents: incidentsPayload.incidents ?? [],
        services: servicesPayload.services ?? [],
        serviceDependencies: servicesPayload.dependencies ?? [],
        health: {
          api: 'ok',
          readiness: ready ? 'ready' : 'not_ready',
          database: databaseCheck.ok ? 'up' : 'down',
          databaseDetail: databaseCheck.detail,
          requireDatabase: deps.requireDatabase,
        },
        liveTelemetryRequired: false,
        readableWhenMonitoredServiceDown: true,
      });
    },
  };
}