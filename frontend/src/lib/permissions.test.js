import { describe, expect, it } from 'vitest';
import { roleHasPermission } from './permissions.js';

describe('role permissions (UI mirror)', () => {
  it('allows SRE to close and execute but not approve', () => {
    expect(roleHasPermission('SRE', 'CLOSE_INCIDENT')).toBe(true);
    expect(roleHasPermission('SRE', 'EXECUTE_REMEDIATION')).toBe(true);
    expect(roleHasPermission('SRE', 'APPROVE_PLAN')).toBe(false);
  });

  it('allows SERVICE_OWNER to approve and update SLO', () => {
    expect(roleHasPermission('SERVICE_OWNER', 'APPROVE_PLAN')).toBe(true);
    expect(roleHasPermission('SERVICE_OWNER', 'UPDATE_SLO_CONFIGURATION')).toBe(true);
    expect(roleHasPermission('SERVICE_OWNER', 'EXECUTE_REMEDIATION')).toBe(false);
  });

  it('restricts MANAGE_OPERATORS to ADMIN', () => {
    expect(roleHasPermission('ADMIN', 'MANAGE_OPERATORS')).toBe(true);
    expect(roleHasPermission('ENGINEERING_MANAGER', 'MANAGE_OPERATORS')).toBe(false);
  });

  it('denies unknown role', () => {
    expect(roleHasPermission(null, 'READ_DIRECTORY')).toBe(false);
    expect(roleHasPermission('GUEST', 'READ_DIRECTORY')).toBe(false);
  });
});
