import { randomUUID } from 'node:crypto';
import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * @returns {import('../../application/ports/out/execution-repository.js').ExecutionRepository}
 */
export function createInMemoryExecutionRepository() {
  /** @type {Map<string, import('../../application/ports/out/execution-repository.js').ActionExecution>} */
  const byId = new Map();
  /** @type {Map<string, string>} */
  const byIdempotency = new Map();
  /** @type {Map<string, string>} */
  const byActionNonRefused = new Map();
  /** @type {import('../../application/ports/out/execution-repository.js').ActionReplayRecord[]} */
  const replays = [];

  return {
    async findById(id) {
      return byId.get(id) ?? null;
    },

    async findByIdempotencyKey(incidentId, idempotencyKey) {
      const id = byIdempotency.get(`${incidentId}::${idempotencyKey}`);
      return id ? byId.get(id) ?? null : null;
    },

    async findByActionId(actionId) {
      for (const exec of byId.values()) {
        if (exec.actionId === actionId && exec.status !== 'REFUSED') {
          return exec;
        }
      }
      return null;
    },

    async listByIncident(incidentId) {
      return [...byId.values()].filter((e) => e.incidentId === incidentId);
    },

    async save(execution) {
      const id = execution.id ?? randomUUID();
      const existing = byId.get(id);
      const idemKey = `${execution.incidentId}::${execution.idempotencyKey}`;

      if (!existing) {
        if (byIdempotency.has(idemKey)) {
          throw new ConflictError(
            'Unique constraint violated: action_executions_incident_id_idempotency_key_key',
          );
        }
        if (
          execution.status !== 'REFUSED' &&
          byActionNonRefused.has(execution.actionId)
        ) {
          throw new ConflictError(
            'Unique constraint violated: one_execution_per_action',
          );
        }
        const saved = {
          ...execution,
          id,
          createdAt: execution.createdAt ?? new Date().toISOString(),
        };
        byId.set(id, saved);
        byIdempotency.set(idemKey, id);
        if (saved.status !== 'REFUSED') {
          byActionNonRefused.set(saved.actionId, id);
        }
        return saved;
      }

      const saved = { ...existing, ...execution, id };
      byId.set(id, saved);
      if (saved.status !== 'REFUSED') {
        byActionNonRefused.set(saved.actionId, id);
      } else {
        byActionNonRefused.delete(saved.actionId);
      }
      return saved;
    },

    async appendReplay(record) {
      const saved = {
        ...record,
        id: record.id ?? randomUUID(),
        receivedAt: record.receivedAt ?? new Date().toISOString(),
      };
      replays.push(saved);
      return saved;
    },

    async listReplaysByExecution(executionId) {
      return replays.filter((r) => r.executionId === executionId);
    },
  };
}
