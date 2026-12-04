import { createResolveAuthenticatedOperator } from './resolve-authenticated-operator.js';

/**
 * @param {{
 *   authGateway: import('../ports/out/auth-gateway.js').AuthGateway,
 *   operators: import('../ports/out/operator-profile-repository.js').OperatorProfileRepository,
 * }} deps
 */
export function createGetOperatorProfile(deps) {
  const resolveOperator = createResolveAuthenticatedOperator(deps);

  /**
   * @param {{ accessToken: string }} input
   */
  return async function getOperatorProfile(input) {
    const { operator, authUser } = await resolveOperator({
      accessToken: input.accessToken,
      requiredPermission: 'READ_DIRECTORY',
    });

    return {
      operator,
      email: authUser.email ?? null,
    };
  };
}
