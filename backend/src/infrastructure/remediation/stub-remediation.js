/**
 * @returns {import('../../application/ports/out/remediation.js').Remediation}
 */
export function createStubRemediation() {
  return {
    async execute(action) {
      return {
        actionId: action.actionId,
        commandId: action.commandId ?? action.actionId,
        status: 'proposed',
        message: 'remediation adapter not configured',
      };
    },
    async compensate(action) {
      return {
        actionId: action.actionId,
        commandId: action.commandId ?? action.actionId,
        status: 'compensated',
        message: 'remediation adapter not configured',
      };
    },
    async health() {
      return { healthy: false, mode: 'stub' };
    },
  };
}
