/**
 * @returns {import('../../application/ports/out/notification.js').Notification}
 */
export function createStubNotification() {
  return {
    async send() {
      return { id: 'notify-stub', status: 'queued' };
    },
  };
}
