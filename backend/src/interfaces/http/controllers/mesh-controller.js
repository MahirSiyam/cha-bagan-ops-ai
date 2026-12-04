/**
 * @param {{
 *   getMeshTopology: () => Promise<unknown>,
 * }} deps
 */
export function createMeshController(deps) {
  return {
    /**
     * @param {import('express').Request} _req
     * @param {import('express').Response} res
     */
    async topology(_req, res) {
      const result = await deps.getMeshTopology();
      res.status(200).json(result);
    },
  };
}