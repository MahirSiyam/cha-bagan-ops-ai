import { describe, expect, it } from 'vitest';
import { createResolveAuthenticatedOperator } from '../../src/application/use-cases/resolve-authenticated-operator.js';
import { createInMemoryOperatorProfileRepository } from '../../src/infrastructure/database/in-memory-operator-profile-repository.js';
import {
  ForbiddenError,
  UnauthorizedError,
} from '../../src/domain/errors/http-domain-error.js';

describe('resolveAuthenticatedOperator', () => {
  const operators = createInMemoryOperatorProfileRepository();

  it('rejects invalid tokens', async () => {
    const useCase = createResolveAuthenticatedOperator({
      authGateway: {
        async validateAccessToken() {
          return null;
        },
      },
      operators,
    });
    await expect(useCase({ accessToken: 'bad' })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('rejects missing operator profiles when auto-provision is off', async () => {
    const useCase = createResolveAuthenticatedOperator({
      authGateway: {
        async validateAccessToken() {
          return { id: '11111111-1111-1111-1111-111111111111' };
        },
      },
      operators,
      autoProvisionOperators: false,
    });
    await expect(useCase({ accessToken: 'tok' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('auto-provisions an active operator profile on first login', async () => {
    const fresh = createInMemoryOperatorProfileRepository();
    const useCase = createResolveAuthenticatedOperator({
      authGateway: {
        async validateAccessToken() {
          return {
            id: '44444444-4444-4444-4444-444444444444',
            email: 'new.ops@example.com',
          };
        },
      },
      operators: fresh,
      autoProvisionOperators: true,
      defaultOperatorRole: 'ADMIN',
    });
    const session = await useCase({ accessToken: 'tok' });
    expect(session.operator.userId).toBe('44444444-4444-4444-4444-444444444444');
    expect(session.operator.role).toBe('ADMIN');
    expect(session.operator.active).toBe(true);
  });

  it('rejects inactive operators and client-independent role resolution', async () => {
    await operators.save({
      userId: '22222222-2222-2222-2222-222222222222',
      displayName: 'Inactive',
      role: 'ADMIN',
      teamId: 'TEAM-PLATFORM',
      active: false,
    });
    const useCase = createResolveAuthenticatedOperator({
      authGateway: {
        async validateAccessToken() {
          return { id: '22222222-2222-2222-2222-222222222222' };
        },
      },
      operators,
    });
    await expect(useCase({ accessToken: 'tok' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('resolves role from operator_profiles and enforces permission', async () => {
    await operators.save({
      userId: '33333333-3333-3333-3333-333333333333',
      displayName: 'SRE One',
      role: 'SRE',
      teamId: 'TEAM-PLATFORM',
      active: true,
    });
    const useCase = createResolveAuthenticatedOperator({
      authGateway: {
        async validateAccessToken() {
          return { id: '33333333-3333-3333-3333-333333333333', email: 'sre@example.com' };
        },
      },
      operators,
    });

    const session = await useCase({
      accessToken: 'tok',
      requiredPermission: 'EXECUTE_REMEDIATION',
    });
    expect(session.operator.role).toBe('SRE');

    await expect(
      useCase({
        accessToken: 'tok',
        requiredPermission: 'APPROVE_PLAN',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
