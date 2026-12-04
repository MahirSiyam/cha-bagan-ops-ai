import { createHash } from 'node:crypto';
import { DomainError } from '../../domain/errors/domain-error.js';
import { normalizeRequestObservation } from '../../domain/engines/telemetry-normalizer.js';
import { ConflictError } from '../../domain/errors/http-domain-error.js';

/**
 * Deterministic official-fixture replay. Never invents missing fixtures or outcomes.
 *
 * @param {{
 *   locateRequestsFixture: (scenarioCode: string) => Promise<{ path: string, missing: string[] }>,
 *   loadCompactFixture: (path: string) => Promise<{
 *     fixtureVersion: string|null,
 *     scenarioCode: string|null,
 *     windowStart: string,
 *     filePath: string,
 *     rows: Record<string, unknown>[],
 *   }>,
 *   scenarioRuns: import('../ports/out/scenario-run-repository.js').ScenarioRunRepository,
 *   telemetry: import('../ports/out/telemetry-repository.js').TelemetryRepository,
 *   evidence: import('../ports/out/evidence-repository.js').EvidenceRepository,
 *   services: import('../ports/out/service-repository.js').ServiceRepository | null,
 *   collectObservations: (input: any) => Promise<any>,
 *   detectForRun?: ((input: any) => Promise<any>) | null,
 *   clock: import('../ports/out/clock.js').Clock,
 * }} deps
 */
export function createReplayFixture(deps) {
  /**
   * @param {{ scenarioCode: string, serviceId?: string, detect?: boolean }} input
   */
  return async function replayFixture(input) {
    const located = await deps.locateRequestsFixture(input.scenarioCode);
    if (!located.path) {
      throw new DomainError(
        `Official fixture files missing for scenario ${input.scenarioCode}: ${located.missing.join('; ')}`,
        { code: 'FIXTURE_MISSING' },
      );
    }

    const fixture = await deps.loadCompactFixture(located.path);
    const digest = createHash('sha256')
      .update(JSON.stringify(fixture.rows))
      .digest('hex');

    const run = await deps.scenarioRuns.create({
      scenarioCode: input.scenarioCode,
      source: 'FIXTURE',
      fixtureVersion: fixture.fixtureVersion,
      fixtureDigest: digest,
      simulatedNow: fixture.windowStart,
      status: 'RUNNING',
      assumptions: {
        fixturePath: fixture.filePath,
        windowStart: fixture.windowStart,
      },
    });

    /** @type {Set<string>|null} */
    let knownServiceIds = null;
    if (deps.services) {
      const services = await deps.services.list({ activeOnly: false });
      knownServiceIds = new Set(services.map((s) => s.id));
    }

    /** @type {string[]} */
    const warnings = [];
    /** @type {Record<string, unknown>[]} */
    const observations = [];

    for (const row of fixture.rows) {
      try {
        const normalized = normalizeRequestObservation(row, { knownServiceIds });
        if (input.serviceId && normalized.serviceId !== input.serviceId) {
          continue;
        }
        observations.push({
          ...row,
          observed_at: normalized.observedAt,
          service_id: normalized.serviceId,
          observation_key: normalized.observationKey,
          request_key: normalized.requestKey,
          route: normalized.route,
          outcome: normalized.outcome,
          status_code: normalized.statusCode,
          attempt_number: normalized.attemptNumber,
          is_canary: normalized.isCanary,
          mesh_rejected: normalized.meshRejected,
          on_edge_path: normalized.onEdgePath,
          latency_ms: normalized.latencyMs,
          trace_id: normalized.traceId,
          span_id: normalized.spanId,
          raw: normalized.raw,
        });
      } catch (error) {
        if (error instanceof DomainError) {
          warnings.push(error.message);
          continue;
        }
        throw error;
      }
    }

    const timestamps = observations
      .map((o) => String(o.observed_at))
      .sort();
    const from = timestamps[0] ?? fixture.windowStart;
    const to = timestamps[timestamps.length - 1] ?? fixture.windowStart;

    const collection = await deps.collectObservations({
      runId: run.id,
      serviceId: input.serviceId ?? 'payments-api',
      from,
      to,
      observations,
    });

    // Persist a REQUEST evidence snapshot referencing the fixture source identity.
    try {
      await deps.evidence.append({
        runId: run.id,
        kind: 'REQUEST',
        source: 'official-fixture',
        sourceKey: digest.slice(0, 24),
        serviceId: input.serviceId ?? null,
        observedAt: to,
        windowStart: from,
        windowEnd: to,
        traceId: null,
        spanId: null,
        requestKey: null,
        queryLocator: {
          scenarioCode: input.scenarioCode,
          fixturePath: fixture.filePath,
        },
        payload: {
          observationCount: collection.observationsStored,
          fixtureVersion: fixture.fixtureVersion,
          fixtureDigest: digest,
        },
        contentDigest: digest,
      });
    } catch (error) {
      if (!(error instanceof ConflictError)) {
        throw error;
      }
    }

    await deps.scenarioRuns.update(run.id, {
      status: warnings.length && collection.observationsStored === 0 ? 'FAILED' : 'COMPLETED',
      endedAt: deps.clock.nowIso(),
      assumptions: {
        ...run.assumptions,
        warnings: [...warnings, ...(collection.warnings ?? [])],
      },
    });

    // Detect right after ingestion (deterministic engines only). Never fails the replay.
    /** @type {any} */
    let detection = null;
    if (input.detect !== false && deps.detectForRun && collection.observationsStored > 0) {
      try {
        detection = await deps.detectForRun({
          runId: run.id,
          serviceId: input.serviceId,
        });
      } catch (error) {
        detection = { error: error instanceof Error ? error.message : String(error) };
      }
    }

    return {
      runId: run.id,
      scenarioCode: input.scenarioCode,
      fixturePath: fixture.filePath,
      fixtureDigest: digest,
      observationsStored: collection.observationsStored,
      duplicatesSkipped: collection.duplicatesSkipped,
      evidenceIds: collection.evidenceIds,
      warnings: [...warnings, ...(collection.warnings ?? [])],
      window: { from, to },
      detection,
      detectedIncidents: detection?.detectedIncidents ?? [],
    };
  };
}
