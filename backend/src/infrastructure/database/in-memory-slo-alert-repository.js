import { randomUUID } from 'node:crypto';

/**
 * @returns {import('../../application/ports/out/slo-alert-repository.js').SloAlertRepository}
 */
export function createInMemorySloAlertRepository() {
  /** @type {Map<string, import('../../application/ports/out/slo-alert-repository.js').SloAlert>} */
  const byId = new Map();

  /** @param {string} sloConfigId @param {string} alertType @param {string} scopeKey */
  function firingKey(sloConfigId, alertType, scopeKey) {
    return `${sloConfigId ?? ''}::${alertType}::${scopeKey}::FIRING`;
  }

  return {
    async upsertFiring(input) {
      const key = firingKey(input.sloConfigId ?? '', input.alertType, input.scopeKey);
      for (const existing of byId.values()) {
        if (
          existing.status === 'FIRING' &&
          existing.alertType === input.alertType &&
          existing.scopeKey === input.scopeKey &&
          (existing.sloConfigId ?? '') === (input.sloConfigId ?? '')
        ) {
          existing.reason = input.reason;
          existing.lastEvaluatedAt = new Date().toISOString();
          return existing;
        }
      }
      const alert = {
        id: randomUUID(),
        runId: input.runId ?? null,
        sloConfigId: input.sloConfigId ?? null,
        alertType: /** @type {any} */ (input.alertType),
        scopeKey: input.scopeKey,
        status: /** @type {'FIRING'} */ ('FIRING'),
        serviceId: input.serviceId ?? null,
        merchantId: input.merchantId ?? null,
        reason: input.reason,
        firstFiredAt: new Date().toISOString(),
        lastEvaluatedAt: new Date().toISOString(),
        clearedAt: null,
        previousValidEvaluationId: input.previousValidEvaluationId ?? null,
      };
      byId.set(alert.id, alert);
      void key;
      return alert;
    },

    async clear(input) {
      for (const existing of byId.values()) {
        if (
          existing.status === 'FIRING' &&
          existing.alertType === input.alertType &&
          existing.scopeKey === input.scopeKey &&
          (existing.sloConfigId ?? '') === (input.sloConfigId ?? '')
        ) {
          existing.status = 'CLEARED';
          existing.clearedAt = new Date().toISOString();
          existing.reason = input.reason;
          existing.lastEvaluatedAt = existing.clearedAt;
          return existing;
        }
      }
      return null;
    },

    async list(filter = {}) {
      let items = [...byId.values()];
      if (filter.status) items = items.filter((a) => a.status === filter.status);
      if (filter.serviceId) items = items.filter((a) => a.serviceId === filter.serviceId);
      if (filter.merchantId) items = items.filter((a) => a.merchantId === filter.merchantId);
      if (filter.alertType) items = items.filter((a) => a.alertType === filter.alertType);
      items.sort((a, b) => Date.parse(b.lastEvaluatedAt) - Date.parse(a.lastEvaluatedAt));
      return items.slice(0, filter.limit ?? 100);
    },
  };
}
