import { DependencyUnavailableError } from '../../domain/errors/http-domain-error.js';
import { createResolveAuthenticatedOperator } from './resolve-authenticated-operator.js';

/**
 * @param {{
 *   authGateway: import('../ports/out/auth-gateway.js').AuthGateway,
 *   operators: import('../ports/out/operator-profile-repository.js').OperatorProfileRepository,
 *   services: import('../ports/out/service-repository.js').ServiceRepository | null,
 * }} deps
 */
export function createListServices(deps) {
  const resolveOperator = createResolveAuthenticatedOperator({
    authGateway: deps.authGateway,
    operators: deps.operators,
  });

  /**
   * @param {{ accessToken: string }} input
   */
  return async function listServices(input) {
    await resolveOperator({
      accessToken: input.accessToken,
      requiredPermission: 'READ_DIRECTORY',
    });

    if (!deps.services) {
      throw new DependencyUnavailableError('Database is not configured');
    }

    const [services, dependencies] = await Promise.all([
      deps.services.list({ activeOnly: true }),
      deps.services.listDependencies(),
    ]);

    return { services, dependencies };
  };
}
