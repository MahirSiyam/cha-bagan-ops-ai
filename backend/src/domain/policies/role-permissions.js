/**
 * Role permission matrix for human-controlled ops actions.
 * AI never executes privileged actions; humans retain control.
 *
 * @typedef {import('../value-objects/operator-role.js').OperatorRole} OperatorRole
 * @typedef {'READ_DIRECTORY'|'REVIEW_ATTRIBUTION'|'APPROVE_PLAN'|'EXECUTE_REMEDIATION'|'CLOSE_INCIDENT'|'MANAGE_OPERATORS'|'UPDATE_SLO_CONFIGURATION'} Permission
 */

/** @type {Record<Permission, readonly OperatorRole[]>} */
export const PERMISSION_ROLES = Object.freeze({
  READ_DIRECTORY: Object.freeze([
    'SRE',
    'PLATFORM_ENGINEER',
    'SERVICE_OWNER',
    'ENGINEERING_MANAGER',
    'ADMIN',
  ]),
  REVIEW_ATTRIBUTION: Object.freeze([
    'SRE',
    'SERVICE_OWNER',
    'ENGINEERING_MANAGER',
    'ADMIN',
  ]),
  APPROVE_PLAN: Object.freeze([
    'SERVICE_OWNER',
    'ENGINEERING_MANAGER',
    'ADMIN',
  ]),
  EXECUTE_REMEDIATION: Object.freeze([
    'SRE',
    'PLATFORM_ENGINEER',
    'ADMIN',
  ]),
  CLOSE_INCIDENT: Object.freeze([
    'SRE',
    'ENGINEERING_MANAGER',
    'ADMIN',
  ]),
  MANAGE_OPERATORS: Object.freeze(['ADMIN']),
  UPDATE_SLO_CONFIGURATION: Object.freeze([
    'SRE',
    'SERVICE_OWNER',
    'ENGINEERING_MANAGER',
    'ADMIN',
  ]),
});

/**
 * @param {OperatorRole} role
 * @param {Permission} permission
 * @returns {boolean}
 */
export function roleHasPermission(role, permission) {
  const allowed = PERMISSION_ROLES[permission];
  return Boolean(allowed?.includes(role));
}

/**
 * @param {Permission} permission
 * @returns {readonly OperatorRole[]}
 */
export function rolesForPermission(permission) {
  return PERMISSION_ROLES[permission] ?? [];
}
