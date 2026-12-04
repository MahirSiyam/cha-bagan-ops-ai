/**
 * @returns {import('../../application/ports/out/change-event.js').ChangeEvent}
 */
export function createStubChangeEvent() {
  return {
    async listChanges() {
      return [];
    },
  };
}
