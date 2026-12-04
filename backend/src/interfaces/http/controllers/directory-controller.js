/**
 * @param {{
 *   listServices: (input: { accessToken: string }) => Promise<unknown>,
 *   listSloConfigs: (input: { accessToken: string, serviceId?: string }) => Promise<unknown>,
 *   getOperatorProfile: (input: { accessToken: string }) => Promise<unknown>,
 * }} deps
 */
export function createDirectoryController(deps) {
  return {
    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async listServices(req, res) {
      const accessToken = /** @type {any} */ (req).accessToken;
      const result = await deps.listServices({ accessToken });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async listSloConfigs(req, res) {
      const accessToken = /** @type {any} */ (req).accessToken;
      const serviceId =
        typeof req.query.serviceId === 'string' ? req.query.serviceId : undefined;
      const result = await deps.listSloConfigs({ accessToken, serviceId });
      res.status(200).json(result);
    },

    /**
     * @param {import('express').Request} req
     * @param {import('express').Response} res
     */
    async getMe(req, res) {
      const accessToken = /** @type {any} */ (req).accessToken;
      const result = await deps.getOperatorProfile({ accessToken });
      res.status(200).json(result);
    },
  };
}
