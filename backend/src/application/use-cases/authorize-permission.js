import { ForbiddenError } from '../../domain/errors/http-domain-error.js';
import { roleHasPermission } from '../../domain/policies/role-permissions.js';

/**
 * Pure authorization helper for later write use cases.
 * @param {import('../../domain/value-objects/operator-role.js').OperatorRole} role
 * @param {import('../../domain/policies/role-permissions.js').Permission} permission
 */
export function assertPermission(role, permission) {
  if (!roleHasPermission(role, permission)) {
    throw new ForbiddenError(`Role ${role} lacks permission ${permission}`);
  }
}
