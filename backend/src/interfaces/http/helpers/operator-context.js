/**
 * @param {import('express').Request} req
 */
export function operatorContextFromRequest(req) {
  const operator = /** @type {import('../../../application/ports/out/operator-profile-repository.js').OperatorProfile | undefined} */ (
    /** @type {any} */ (req).operator
  );
  if (!operator) {
    throw new Error('Authenticated operator missing on request');
  }
  return {
    operatorRole: operator.role,
    operatorId: operator.userId,
  };
}