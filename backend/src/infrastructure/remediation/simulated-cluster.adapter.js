import { DomainError } from '../../domain/errors/domain-error.js';

/**
 * SimulatedClusterAdapter — controlled config mutations against ops.simulated_config_state.
 * Does not touch real Kubernetes. Idempotent on (runId, objectId, fieldPath, digest).
 *
 * Future Git/K8s adapters must implement the same command/compensate contracts and
 * reconciliation; DB transactions alone do not guarantee exactly-once external effects.
 *
 * @param {{
 *   simulatedConfig: import('../../application/ports/out/simulated-config-repository.js').SimulatedConfigRepository,
 *   clock?: { nowIso: () => string },
 * }} deps
 * @returns {import('../../application/ports/out/remediation.js').Remediation}
 */
export function createSimulatedClusterAdapter(deps) {
  /** @type {Set<string>} */
  const appliedDigests = new Set();

  return {
    async health() {
      return { healthy: true, mode: 'simulated-cluster' };
    },

    async execute(request) {
      return applyChange(request, { compensate: false });
    },

    async compensate(request) {
      return applyChange(request, { compensate: true });
    },
  };

  /**
   * @param {import('../../application/ports/out/remediation.js').RemediationExecuteRequest} request
   * @param {{ compensate: boolean }} options
   */
  async function applyChange(request, options) {
    if (request.dryRun) {
      return {
        actionId: request.actionId,
        commandId: request.commandId,
        status: 'proposed',
        message: 'dry-run only — no simulated state mutation',
        beforeState: null,
        afterState: null,
        details: { dryRun: true },
      };
    }

    const objectId =
      request.targetObjectId ??
      String(request.params.objectId ?? request.params.targetObjectId ?? '');
    const fieldPath = String(
      request.params.fieldPath ??
        request.params.field ??
        defaultFieldForLadder(request.type),
    );
    // ESCALATE is a human hand-off, not a cluster mutation: nothing to write.
    if (request.type === 'ESCALATE' && !objectId) {
      return {
        actionId: request.actionId,
        commandId: request.commandId,
        status: options.compensate ? 'compensated' : 'executed',
        message: 'Escalation recorded for human operators; no configuration mutated',
        beforeState: null,
        afterState: { escalated: true, target: request.target },
        details: { mode: 'simulated', ladder: request.type, mutated: false },
      };
    }

    if (!request.runId || !objectId || !fieldPath) {
      throw new DomainError(
        'Simulated execution requires runId, objectId and fieldPath',
        { code: 'SIMULATED_TARGET_INCOMPLETE' },
      );
    }

    const idempotentKey = `${request.runId}:${objectId}:${fieldPath}:${request.actionDigest}:${options.compensate ? 'c' : 'e'}`;
    const existing = await deps.simulatedConfig.find(
      request.runId,
      objectId,
      fieldPath,
    );

    if (appliedDigests.has(idempotentKey)) {
      return {
        actionId: request.actionId,
        commandId: request.commandId,
        status: options.compensate ? 'compensated' : 'executed',
        message: 'Idempotent adapter replay — side effect already applied',
        beforeState: existing,
        afterState: existing,
        idempotentReplay: true,
        details: { mode: 'simulated', idempotentKey },
      };
    }

    if (
      request.expectedVersion != null &&
      existing &&
      existing.version !== request.expectedVersion
    ) {
      throw new DomainError(
        `Stale configuration: expected version ${request.expectedVersion}, found ${existing.version}`,
        { code: 'STALE_CONFIGURATION' },
      );
    }

    if (
      request.expectedBefore !== undefined &&
      existing &&
      JSON.stringify(existing.value) !== JSON.stringify(request.expectedBefore)
    ) {
      throw new DomainError(
        'Stale configuration: before value does not match expected',
        { code: 'STALE_CONFIGURATION' },
      );
    }

    const beforeState = existing
      ? { value: existing.value, version: existing.version, fieldPath }
      : { value: null, version: 0, fieldPath };

    const nextValue = options.compensate
      ? resolveCompensationValue(request, beforeState)
      : resolveDesiredValue(request, beforeState);

    const updated = await deps.simulatedConfig.upsert({
      runId: request.runId,
      objectId,
      fieldPath,
      value: nextValue,
      expectedVersion: existing?.version ?? null,
      updatedAt: deps.clock?.nowIso?.() ?? new Date().toISOString(),
    });

    appliedDigests.add(idempotentKey);

    return {
      actionId: request.actionId,
      commandId: request.commandId,
      status: options.compensate ? 'compensated' : 'executed',
      message: options.compensate
        ? 'Simulated compensation applied'
        : 'Simulated configuration change applied',
      beforeState,
      afterState: {
        value: updated.value,
        version: updated.version,
        fieldPath,
      },
      details: {
        mode: 'simulated',
        ladder: request.type,
        objectId,
        fieldPath,
        idempotentKey,
      },
    };
  }
}

/**
 * @param {string} ladder
 */
function defaultFieldForLadder(ladder) {
  switch (ladder) {
    case 'RETRY_BACKOFF':
      return 'trafficPolicy.connectionPool.http.http1MaxPendingRequests';
    case 'CIRCUIT_BREAK':
      return 'trafficPolicy.outlierDetection.baseEjectionTime';
    case 'ROLL_BACK':
      return 'spec.replicas';
    case 'QUARANTINE':
      return 'metadata.labels.quarantine';
    case 'FALL_BACK':
      return 'trafficPolicy.loadBalancer.simple';
    case 'REFRESH':
      return 'metadata.annotations.lastRefresh';
    default:
      return 'status.simulatedFlag';
  }
}

/**
 * @param {import('../../application/ports/out/remediation.js').RemediationExecuteRequest} request
 * @param {object} before
 */
function resolveDesiredValue(request, before) {
  if (request.params.desiredValue !== undefined) {
    return request.params.desiredValue;
  }
  if (request.params.toRevision !== undefined) {
    return { revision: request.params.toRevision, previous: before.value };
  }
  if (request.type === 'QUARANTINE') {
    return { quarantined: true, selector: request.params.selector ?? null };
  }
  if (request.type === 'RETRY_BACKOFF') {
    return {
      strategy: request.params.strategy ?? 'exponential',
      maxAttempts: request.params.maxAttempts ?? 3,
    };
  }
  if (request.type === 'ESCALATE') {
    return { escalated: true, at: new Date().toISOString() };
  }
  return {
    applied: request.type,
    target: request.target,
    at: new Date().toISOString(),
  };
}

/**
 * @param {import('../../application/ports/out/remediation.js').RemediationExecuteRequest} request
 * @param {object} before
 */
function resolveCompensationValue(request, before) {
  if (request.params.compensateTo !== undefined) {
    return request.params.compensateTo;
  }
  if (before?.value && typeof before.value === 'object' && before.value.previous !== undefined) {
    return before.value.previous;
  }
  return null;
}
