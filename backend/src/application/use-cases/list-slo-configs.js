import { DependencyUnavailableError } from '../../domain/errors/http-domain-error.js';
import { createResolveAuthenticatedOperator } from './resolve-authenticated-operator.js';

/**
 * @param {{
 *   authGateway: import('../ports/out/auth-gateway.js').AuthGateway,
 *   operators: import('../ports/out/operator-profile-repository.js').OperatorProfileRepository,
 *   sloConfigs: import('../ports/out/slo-config-repository.js').SloConfigRepository | null,
 * }} deps
 */
export function createListSloConfigs(deps) {
  const resolveOperator = createResolveAuthenticatedOperator({
    authGateway: deps.authGateway,
    operators: deps.operators,
  });

  /**
   * @param {{ accessToken: string, serviceId?: string }} input
   */
  return async function listSloConfigs(input) {
    await resolveOperator({
      accessToken: input.accessToken,
      requiredPermission: 'READ_DIRECTORY',
    });

    if (!deps.sloConfigs) {
      throw new DependencyUnavailableError('Database is not configured');
    }

    const configs = await deps.sloConfigs.list({
      serviceId: input.serviceId,
      activeOnly: true,
    });

    return { configs };
  };
}
