import { describe, expect, it } from 'vitest';
import { createInvestigateIncident } from '../../src/application/use-cases/investigate-incident.js';
import { createReviewAttribution } from '../../src/application/use-cases/review-attribution.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { createInMemoryEvidenceRepository } from '../../src/infrastructure/database/in-memory-evidence-repository.js';
import { createInMemoryAttributionRepository } from '../../src/infrastructure/database/in-memory-attribution-repository.js';
import { createInMemoryAiAnalysisRepository } from '../../src/infrastructure/database/in-memory-ai-analysis-repository.js';
import { createInMemoryAuditStore } from '../../src/infrastructure/audit/in-memory-audit-store.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';
import { createFallbackReasoning } from '../../src/infrastructure/reasoning/fallback-reasoning.adapter.js';
import { createLlmReasoningAdapter } from '../../src/infrastructure/reasoning/llm-reasoning.adapter.js';
import { createResilientReasoning } from '../../src/infrastructure/reasoning/resilient-reasoning.adapter.js';

async function seedIncidentAndEvidence() {
  const incidents = createInMemoryIncidentRepository();
  const evidence = createInMemoryEvidenceRepository();
  const attributions = createInMemoryAttributionRepository();
  const aiAnalysis = createInMemoryAiAnalysisRepository();
  const clock = createSystemClockAdapter();
  const audit = createInMemoryAuditStore({ clock });

  const incident = await incidents.save({
    id: '11111111-1111-1111-1111-111111111111',
    runId: '22222222-2222-2222-2222-222222222222',
    serviceId: 'payments-api',
    summary: 'SLO anomaly',
    fingerprint: 'fp-1',
    category: 'UNKNOWN',
    severity: 'UNATTRIBUTED',
    severityReason: 'Pending',
    status: 'DETECTED',
    decisionStatus: 'PENDING',
    recurrenceOf: null,
    detectedAt: '2026-05-01T10:10:00.000Z',
    updatedAt: '2026-05-01T10:10:00.000Z',
    statusEnteredAt: '2026-05-01T10:10:00.000Z',
    version: 1,
  });

  for (const [id, kind, signal] of [
    ['33333333-3333-3333-3333-333333333301', 'METRIC', 'connection pool overflow'],
    ['33333333-3333-3333-3333-333333333302', 'LOG', 'rate_limit shedding'],
    ['33333333-3333-3333-3333-333333333303', 'TRACE', 'UNAVAILABLE'],
  ]) {
    await evidence.append({
      id,
      runId: incident.runId,
      kind,
      source: 'fixture',
      sourceKey: id,
      serviceId: 'payments-api',
      observedAt: '2026-05-01T10:12:00.000Z',
      windowStart: '2026-05-01T10:00:00.000Z',
      windowEnd: '2026-05-01T10:15:00.000Z',
      traceId: null,
      spanId: null,
      requestKey: null,
      queryLocator: { service: 'payments-api' },
      payload: { signal, message: signal },
      contentDigest: null,
    });
  }

  return { incidents, evidence, attributions, aiAnalysis, clock, audit, incident };
}

describe('InvestigateIncident / ReviewAttribution', () => {
  it('investigates with deterministic fallback and records analysis metadata', async () => {
    const ctx = await seedIncidentAndEvidence();
    const investigate = createInvestigateIncident({
      incidents: ctx.incidents,
      evidence: ctx.evidence,
      reasoning: createFallbackReasoning(),
      attributions: ctx.attributions,
      aiAnalysis: ctx.aiAnalysis,
      audit: ctx.audit,
      clock: ctx.clock,
    });

    const result = await investigate({
      incidentId: ctx.incident.id,
      windowStart: '2026-05-01T10:00:00.000Z',
      windowEnd: '2026-05-01T10:15:00.000Z',
    });

    expect(result.incidentId).toBe(ctx.incident.id);
    expect(['ATTRIBUTED', 'NEEDS_REVIEW']).toContain(result.attributionStatus);
    expect(result.proposal.inputDigest).toBeTruthy();
    expect(result.proposal.latencyMs).toBeGreaterThanOrEqual(0);

    const runs = await ctx.aiAnalysis.listByIncident(ctx.incident.id);
    expect(runs.length).toBeGreaterThanOrEqual(1);
    expect(runs[0].inputEvidenceIds.length).toBeGreaterThan(0);

    const updated = await ctx.incidents.findById(ctx.incident.id);
    expect(['ATTRIBUTED', 'NEEDS_REVIEW']).toContain(updated?.status);
    expect(updated?.decisionStatus).toBe('PENDING');
  });

  it('does not invent evidence under provider outage (fallback path)', async () => {
    const ctx = await seedIncidentAndEvidence();
    const primary = createLlmReasoningAdapter({
      apiKey: 'k',
      modelName: 'm',
      fetchImpl: async () => {
        throw new Error('outage');
      },
    });
    const reasoning = createResilientReasoning({
      primary,
      fallback: createFallbackReasoning(),
    });

    const investigate = createInvestigateIncident({
      incidents: ctx.incidents,
      evidence: ctx.evidence,
      reasoning,
      attributions: ctx.attributions,
      aiAnalysis: ctx.aiAnalysis,
      audit: ctx.audit,
      clock: ctx.clock,
    });

    const result = await investigate({
      incidentId: ctx.incident.id,
      windowStart: '2026-05-01T10:00:00.000Z',
      windowEnd: '2026-05-01T10:15:00.000Z',
    });

    const known = new Set(result.bundle.matchedEvidenceIds);
    for (const id of result.evidenceIds) {
      expect(known.has(id)).toBe(true);
    }
    expect(result.proposal.usedFallback).toBe(true);
  });

  it('records operator corrections on review', async () => {
    const ctx = await seedIncidentAndEvidence();
    const attribution = await ctx.attributions.save({
      id: '44444444-4444-4444-4444-444444444444',
      runId: ctx.incident.runId,
      incidentId: ctx.incident.id,
      analysisId: null,
      revisionId: null,
      causeType: 'TRAFFIC_CONTROL',
      status: 'PROPOSED',
      causalServiceId: 'payments-api',
      causalComponent: 'mesh',
      explanation: 'rate limit',
      ruledOut: [{ hypothesis: 'pod', reason: 'no' }],
      missingEvidence: [],
      reviewerId: null,
      reviewedAt: null,
      reviewNote: null,
    });

    const review = createReviewAttribution({
      attributions: ctx.attributions,
      incidents: ctx.incidents,
      aiAnalysis: ctx.aiAnalysis,
      audit: ctx.audit,
      clock: ctx.clock,
    });

    const { attribution: updated } = await review({
      operatorRole: 'SRE',
      operatorId: '55555555-5555-5555-5555-555555555555',
      attributionId: attribution.id,
      decision: 'CONFIRMED',
      reviewNote: 'Looks correct',
      correctedCategory: 'MESH_TRAFFIC_EVENT',
    });

    expect(updated.status).toBe('CONFIRMED');
    expect(updated.reviewerId).toBe('55555555-5555-5555-5555-555555555555');
    const incident = await ctx.incidents.findById(ctx.incident.id);
    expect(incident?.decisionStatus).toBe('CONFIRMED');
    expect(incident?.category).toBe('MESH_TRAFFIC_EVENT');
  });
});
