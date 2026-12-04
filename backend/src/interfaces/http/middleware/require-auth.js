/**
 * Extracts Bearer token and invokes the resolve-operator use case.
 * Controllers still call authenticated use cases; this only attaches context.
 *
 * @param {{
 *   resolveAuthenticatedOperator: (input: { accessToken: string }) => Promise<{
 *     operator: import('../../../application/ports/out/operator-profile-repository.js').OperatorProfile,
 *     authUser: import('../../../application/ports/out/auth-gateway.js').AuthUser,
 *   }>
 * }} deps
 */
export function createRequireAuth(deps) {
  /**
   * @param {import('express').Request} req
   * @param {import('express').Response} _res
   * @param {import('express').NextFunction} next
   */
  return async function requireAuth(req, _res, next) {
    try {
      const header = req.headers.authorization;
      const token =
        typeof header === 'string' && header.startsWith('Bearer ')
          ? header.slice('Bearer '.length).trim()
          : '';

      const session = await deps.resolveAuthenticatedOperator({
        accessToken: token,
      });

      /** @type {any} */ (req).operator = session.operator;
      /** @type {any} */ (req).authUser = session.authUser;
      /** @type {any} */ (req).accessToken = token;
      next();
    } catch (error) {
      next(error);
    }
  };
}
