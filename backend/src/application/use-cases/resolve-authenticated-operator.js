import {
  ForbiddenError,
  UnauthorizedError,
} from '../../domain/errors/http-domain-error.js';
import { roleHasPermission } from '../../domain/policies/role-permissions.js';

/**
 * @param {{
 *   authGateway: import('../ports/out/auth-gateway.js').AuthGateway,
 *   operators: import('../ports/out/operator-profile-repository.js').OperatorProfileRepository,
 *   autoProvisionOperators?: boolean,
 *   defaultOperatorRole?: import('../../domain/value-objects/operator-role.js').OperatorRole,
 * }} deps
 */
export function createResolveAuthenticatedOperator(deps) {
  /**
   * @param {{ accessToken: string, requiredPermission?: import('../../domain/policies/role-permissions.js').Permission }} input
   */
  return async function resolveAuthenticatedOperator(input) {
    const authUser = await deps.authGateway.validateAccessToken(input.accessToken);
    if (!authUser) {
      throw new UnauthorizedError('Invalid or missing access token');
    }

    let profile = await deps.operators.findByUserId(authUser.id);
    if (!profile && deps.autoProvisionOperators) {
      const displayName =
        authUser.email?.split('@')[0]?.replace(/[._-]+/g, ' ')?.trim() ||
        'Operator';
      profile = await deps.operators.save({
        userId: authUser.id,
        displayName,
        role: deps.defaultOperatorRole ?? 'ADMIN',
        teamId: 'TEAM-PLATFORM',
        active: true,
      });
    }
    if (!profile) {
      throw new ForbiddenError('No operator profile for this account');
    }
    if (!profile.active) {
      throw new ForbiddenError('Operator account is inactive');
    }

    if (
      input.requiredPermission &&
      !roleHasPermission(profile.role, input.requiredPermission)
    ) {
      throw new ForbiddenError(
        `Role ${profile.role} lacks permission ${input.requiredPermission}`,
      );
    }

    return {
      authUser,
      operator: profile,
    };
  };
}
