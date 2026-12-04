/**
 * @param {{
 *   checkDatabase: () => Promise<{ ok: boolean, detail: string }>,
 *   requireDatabase: boolean,
 *   clock: import('../../../application/ports/out/clock.js').Clock,
 * }} deps
 */
export function createHealthController(deps) {
  return {
    /**
     * @param {import('express').Request} _req
     * @param {import('express').Response} res
     */
    live(_req, res) {
      res.status(200).json({
        status: 'ok',
        checkedAt: deps.clock.nowIso(),
      });
    },

    /**
     * @param {import('express').Request} _req
     * @param {import('express').Response} res
     */
    async ready(_req, res) {
      const database = await deps.checkDatabase();
      const dependencies = { database };

      const ready = deps.requireDatabase ? database.ok : true;
      const statusCode = ready ? 200 : 503;

      res.status(statusCode).json({
        status: ready ? 'ready' : 'not_ready',
        checkedAt: deps.clock.nowIso(),
        dependencies,
      });
    },
  };
}
