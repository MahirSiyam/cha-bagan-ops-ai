/** @typedef {'SRE'|'PLATFORM_ENGINEER'|'SERVICE_OWNER'|'ENGINEERING_MANAGER'|'ADMIN'} OperatorRole */

/** @type {readonly OperatorRole[]} */
export const OPERATOR_ROLES = Object.freeze([
  'SRE',
  'PLATFORM_ENGINEER',
  'SERVICE_OWNER',
  'ENGINEERING_MANAGER',
  'ADMIN',
]);

/**
 * @param {string} value
 * @returns {value is OperatorRole}
 */
export function isOperatorRole(value) {
  return OPERATOR_ROLES.includes(/** @type {OperatorRole} */ (value));
}
