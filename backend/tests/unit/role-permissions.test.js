import { describe, expect, it } from 'vitest';
import {
  PERMISSION_ROLES,
  roleHasPermission,
} from '../../src/domain/policies/role-permissions.js';

describe('role permissions', () => {
  it('documents required privileged actions', () => {
    expect(Object.keys(PERMISSION_ROLES).sort()).toEqual(
      [
        'APPROVE_PLAN',
        'CLOSE_INCIDENT',
        'EXECUTE_REMEDIATION',
        'MANAGE_OPERATORS',
        'READ_DIRECTORY',
        'REVIEW_ATTRIBUTION',
        'UPDATE_SLO_CONFIGURATION',
      ].sort(),
    );
  });

  it('allows attribution review for SRE/Service Owner/EM/Admin only', () => {
    expect(roleHasPermission('SRE', 'REVIEW_ATTRIBUTION')).toBe(true);
    expect(roleHasPermission('SERVICE_OWNER', 'REVIEW_ATTRIBUTION')).toBe(true);
    expect(roleHasPermission('ENGINEERING_MANAGER', 'REVIEW_ATTRIBUTION')).toBe(true);
    expect(roleHasPermission('ADMIN', 'REVIEW_ATTRIBUTION')).toBe(true);
    expect(roleHasPermission('PLATFORM_ENGINEER', 'REVIEW_ATTRIBUTION')).toBe(false);
  });

  it('allows plan approval for Service Owner/EM/Admin', () => {
    expect(roleHasPermission('SERVICE_OWNER', 'APPROVE_PLAN')).toBe(true);
    expect(roleHasPermission('ENGINEERING_MANAGER', 'APPROVE_PLAN')).toBe(true);
    expect(roleHasPermission('ADMIN', 'APPROVE_PLAN')).toBe(true);
    expect(roleHasPermission('SRE', 'APPROVE_PLAN')).toBe(false);
    expect(roleHasPermission('PLATFORM_ENGINEER', 'APPROVE_PLAN')).toBe(false);
  });

  it('allows remediation execution for SRE/Platform Engineer/Admin', () => {
    expect(roleHasPermission('SRE', 'EXECUTE_REMEDIATION')).toBe(true);
    expect(roleHasPermission('PLATFORM_ENGINEER', 'EXECUTE_REMEDIATION')).toBe(true);
    expect(roleHasPermission('ADMIN', 'EXECUTE_REMEDIATION')).toBe(true);
    expect(roleHasPermission('SERVICE_OWNER', 'EXECUTE_REMEDIATION')).toBe(false);
  });

  it('allows incident closure for SRE/EM/Admin', () => {
    expect(roleHasPermission('SRE', 'CLOSE_INCIDENT')).toBe(true);
    expect(roleHasPermission('ENGINEERING_MANAGER', 'CLOSE_INCIDENT')).toBe(true);
    expect(roleHasPermission('ADMIN', 'CLOSE_INCIDENT')).toBe(true);
    expect(roleHasPermission('PLATFORM_ENGINEER', 'CLOSE_INCIDENT')).toBe(false);
    expect(roleHasPermission('SERVICE_OWNER', 'CLOSE_INCIDENT')).toBe(false);
  });
});
