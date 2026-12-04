import { describe, expect, it } from 'vitest';
import { validateAttribution } from '../../src/domain/engines/attribution-validation.engine.js';
import { parseAttributionOutput } from '../../src/infrastructure/reasoning/attribution-schemas.js';

function emptyBundle(serviceId = 'payments-api') {
  return {
    serviceId,
    windowStart: '2026-05-01T10:00:00.000Z',
    windowEnd: '2026-05-01T10:15:00.000Z',
    metrics: [{ id: 'met-1', kind: 'METRIC', serviceId, payload: {} }],
    logs: [{ id: 'log-1', kind: 'LOG', serviceId, payload: {} }],
    traces: [{ id: 'tr-1', kind: 'TRACE', serviceId, payload: {} }],
    configRevisions: [
      {
        id: 'cfg-1',
        kind: 'CONFIG_REVISION',
        serviceId: 'ledger-service',
        payload: {
          commitSha: 'a41f9c2',
          author: 'alice',
          committed_at: '2026-05-01T09:50:00.000Z',
          diff: {
            'trafficPolicy.connectionPool.tcp.maxConnections': {
              previous: 200,
              current: 20,
            },
          },
        },
      },
    ],
    controllerStates: [],
    other: [],
    matchedEvidenceIds: ['met-1', 'log-1', 'tr-1', 'cfg-1'],
    rejectedEvidenceIds: [],
    warnings: [],
    topology: { serviceId, edges: [], relatedServices: ['ledger-service'] },
  };
}

describe('attribution Zod ACL', () => {
  it('fails attributed results with empty evidence or alternatives', () => {
    const emptyEvidence = parseAttributionOutput({
      incident_id: 'INC-1',
      category: 'INTERNAL_SYSTEM_ERROR',
      attribution_status: 'ATTRIBUTED',
      summary: 'x',
      cause: {
        affected_service: 'payments-api',
        causal_service: 'ledger-service',
      },
      evidence_ids: [],
      ruled_out_alternatives: [{ hypothesis: 'h', reason: 'r' }],
      missing_evidence: [],
      uncertainty: 'LOW',
    });
    expect(emptyEvidence.success).toBe(false);

    const emptyRuledOut = parseAttributionOutput({
      incident_id: 'INC-1',
      category: 'INTERNAL_SYSTEM_ERROR',
      attribution_status: 'ATTRIBUTED',
      summary: 'x',
      cause: {
        affected_service: 'payments-api',
        causal_service: 'ledger-service',
      },
      evidence_ids: ['met-1'],
      ruled_out_alternatives: [],
      missing_evidence: [],
      uncertainty: 'LOW',
    });
    expect(emptyRuledOut.success).toBe(false);
  });
});

describe('attribution semantic validation', () => {
  it('rejects hallucinated evidence references', () => {
    const result = validateAttribution(
      {
        incident_id: 'INC-1',
        category: 'INTERNAL_SYSTEM_ERROR',
        attribution_status: 'ATTRIBUTED',
        summary: 'claim',
        cause: {
          affected_service: 'payments-api',
          causal_service: 'ledger-service',
        },
        evidence_ids: ['met-1', 'hallucinated-id'],
        ruled_out_alternatives: [{ hypothesis: 'other', reason: 'no support' }],
        missing_evidence: [],
        uncertainty: 'LOW',
      },
      {
        incidentId: 'INC-1',
        symptomaticServiceId: 'payments-api',
        bundle: emptyBundle(),
        knownEvidenceIds: ['met-1', 'log-1', 'tr-1', 'cfg-1'],
      },
    );
    expect(result.ok).toBe(false);
    expect(result.attributionStatus).toBe('NEEDS_REVIEW');
    expect(result.errors.some((e) => e.includes('Hallucinated'))).toBe(true);
  });

  it('rejects unknown causal services', () => {
    const result = validateAttribution(
      {
        incident_id: 'INC-1',
        category: 'INTERNAL_SYSTEM_ERROR',
        attribution_status: 'ATTRIBUTED',
        summary: 'claim',
        cause: {
          affected_service: 'payments-api',
          causal_service: 'made-up-service',
        },
        evidence_ids: ['met-1', 'log-1', 'tr-1'],
        ruled_out_alternatives: [{ hypothesis: 'other', reason: 'no' }],
        missing_evidence: [],
        uncertainty: 'MEDIUM',
      },
      {
        incidentId: 'INC-1',
        symptomaticServiceId: 'payments-api',
        bundle: emptyBundle(),
        knownEvidenceIds: ['met-1', 'log-1', 'tr-1', 'cfg-1'],
      },
    );
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('Unknown causal_service'))).toBe(
      true,
    );
  });

  it('rejects wrong configuration values against stored revision', () => {
    const result = validateAttribution(
      {
        incident_id: 'INC-1',
        category: 'INTERNAL_SYSTEM_ERROR',
        attribution_status: 'ATTRIBUTED',
        summary: 'pool reduced',
        cause: {
          affected_service: 'payments-api',
          causal_service: 'ledger-service',
          object_kind: 'DestinationRule',
          object_name: 'ledger-service',
          field: 'trafficPolicy.connectionPool.tcp.maxConnections',
          previous_value: 999,
          current_value: 1,
          commit_sha: 'a41f9c2',
          author: 'alice',
          change_timestamp: '2026-05-01T09:50:00.000Z',
        },
        evidence_ids: ['met-1', 'log-1', 'tr-1', 'cfg-1'],
        ruled_out_alternatives: [{ hypothesis: 'pod', reason: 'no pod signal' }],
        missing_evidence: [],
        uncertainty: 'LOW',
      },
      {
        incidentId: 'INC-1',
        symptomaticServiceId: 'payments-api',
        bundle: emptyBundle(),
        knownEvidenceIds: ['met-1', 'log-1', 'tr-1', 'cfg-1'],
      },
    );
    expect(result.ok).toBe(false);
    expect(
      result.errors.some(
        (e) => e.includes('previous_value') || e.includes('current_value'),
      ),
    ).toBe(true);
  });

  it('marks ambiguous / incomplete attribution as NEEDS_REVIEW and preserves input', () => {
    const candidate = {
      incident_id: 'INC-1',
      category: 'UNKNOWN',
      attribution_status: 'NEEDS_REVIEW',
      summary: 'ambiguous',
      cause: null,
      evidence_ids: [],
      ruled_out_alternatives: [],
      missing_evidence: ['traces'],
      uncertainty: 'HIGH',
    };
    const result = validateAttribution(candidate, {
      incidentId: 'INC-1',
      symptomaticServiceId: 'payments-api',
      bundle: emptyBundle(),
      knownEvidenceIds: [],
    });
    expect(result.ok).toBe(false);
    expect(result.candidate.summary).toBe('ambiguous');
    expect(result.candidate.missing_evidence).toContain('traces');
  });

  it('refuses fx-rates-service / fx-rates-cache causal confusion', () => {
    const result = validateAttribution(
      {
        incident_id: 'INC-1',
        category: 'INTERNAL_SYSTEM_ERROR',
        attribution_status: 'ATTRIBUTED',
        summary: 'confused',
        cause: {
          affected_service: 'fx-rates-service',
          causal_service: 'fx-rates-cache',
        },
        evidence_ids: ['met-1'],
        ruled_out_alternatives: [{ hypothesis: 'x', reason: 'y' }],
        missing_evidence: [],
        uncertainty: 'LOW',
      },
      {
        incidentId: 'INC-1',
        symptomaticServiceId: 'fx-rates-service',
        bundle: emptyBundle('fx-rates-service'),
        knownEvidenceIds: ['met-1', 'log-1', 'tr-1', 'cfg-1'],
      },
    );
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('fx-rates'))).toBe(true);
  });
});
