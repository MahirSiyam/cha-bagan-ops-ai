/**
 * Output port: notify humans / channels of investigation outcomes.
 *
 * @typedef {object} NotificationMessage
 * @property {string} channel
 * @property {string} subject
 * @property {string} body
 * @property {string} [severityId]
 * @property {Record<string, unknown>} [metadata]
 *
 * @typedef {object} NotificationReceipt
 * @property {string} id
 * @property {'queued'|'sent'|'failed'} status
 *
 * @typedef {object} Notification
 * @property {(message: NotificationMessage) => Promise<NotificationReceipt>} send
 */

export {};
