import { describe, expect, it } from 'vitest';
import {
  ALLOWED_TRANSITIONS,
  assertTransition,
  canTransition,
  allowsHumanClosure,
  allowsSafeExecutionFrom,
  transitionPath,
  DECISION_STATUSES,
} from '../../src/domain/policies/incident-lifecycle.js';
import { DomainError } from '../../src/domain/errors/domain-error.js';
import { createIncidentTransitionService } from '../../src/application/services/incident-transition.service.js';
import { createInMemoryIncidentRepository } from '../../src/infrastructure/database/in-memory-incident-repository.js';
import { createInMemoryAuditStore } from '../../src/infrastructure/audit/in-memory-audit-store.js';
import { createSystemClockAdapter } from '../../src/infrastructure/clock/system-clock.adapter.js';

describe('R6 incident lifecycle state machine', () => {
  it('encodes SQL-compatible allowed transitions', () => {
    expect(canTransition('DETECTED', 'ATTRIBUTING')).toBe(true);
    expect(canTransition('PLANNING', 'EXECUTING')).toBe(true);
    expect(canTransition('PLANNING', 'AWAITING_APPROVAL')).toBe(true);
    expect(canTransition('VERIFYING', 'RESOLVED')).toBe(true);
    expect(canTransition('VERIFYING', 'PLANNING')).toBe(true);
    expect(canTransition('RESOLVED', 'ATTRIBUTING')).toBe(true);
    expect(canTransition('ESCALATED', 'PLANNING')).toBe(true);
    expect(canTransition('DETECTED', 'RESOLVED')).toBe(false);
    expect(canTransition('EXECUTING', 'RESOLVED')).toBe(false);
  });

  it('allows safe-action execution directly from PLANNING', () => {
    expect(allowsSafeExecutionFrom('PLANNING')).toBe(true);
    expect(allowsSafeExecutionFrom('AWAITING_APPROVAL')).toBe(true);
    expect(allowsSafeExecutionFrom('ATTRIBUTED')).toBe(false);
  });

  it('requires VERIFYING for human closure', () => {
    expect(allowsHumanClosure('VERIFYING')).toBe(true);
    expect(allowsHumanClosure('EXECUTING')).toBe(false);
    expect(allowsHumanClosure('RESOLVED')).toBe(false);
  });

  it('keeps decision statuses separate from processing statuses', () => {
    expect(DECISION_STATUSES).toEqual([
      'PENDING',
      'CONFIRMED',
      'CORRECTED',
      'REJECTED',
    ]);
    expect(Object.keys(ALLOWED_TRANSITIONS)).not.toContain('PENDING');
  });

  it('supports multi-hop path PLANNING → VERIFYING via EXECUTING', () => {
    expect(transitionPath('PLANNING', 'VERIFYING')).toEqual([
      'EXECUTING',
      'VERIFYING',
    ]);
    expect(() => assertTransition('PLANNING', 'VERIFYING')).toThrow(DomainError);
  });

  it('transition service advances status and optional decision independently', async () => {
    const clock = createSystemClockAdapter();
    const incidents = createInMemoryIncidentRepository();
    const audit = createInMemoryAuditStore({ clock });
    const service = createIncidentTransitionService({ incidents, audit, clock });

    const incident = await incidents.save({
      id: '11111111-1111-1111-1111-111111111111',
      runId: '22222222-2222-2222-2222-222222222222',
      serviceId: 'payments-api',
      summary: 'lifecycle',
      fingerprint: 'fp',
      category: 'INTERNAL_SYSTEM_ERROR',
      severity: 'SEV-2',
      severityReason: 'test',
      status: 'ATTRIBUTED',
      decisionStatus: 'PENDING',
      recurrenceOf: null,
      detectedAt: clock.nowIso(),
      updatedAt: clock.nowIso(),
      statusEnteredAt: clock.nowIso(),
      version: 1,
    });

    const { incident: planned, transitions } = await service.transition({
      incidentId: incident.id,
      toStatus: 'PLANNING',
      note: 'start planning',
    });
    expect(planned.status).toBe('PLANNING');
    expect(planned.decisionStatus).toBe('PENDING');
    expect(transitions).toEqual(['PLANNING']);

    const { incident: confirmed } = await service.transition({
      incidentId: incident.id,
      toStatus: 'PLANNING',
      decisionStatus: 'CONFIRMED',
    });
    expect(confirmed.status).toBe('PLANNING');
    expect(confirmed.decisionStatus).toBe('CONFIRMED');
  });
});
