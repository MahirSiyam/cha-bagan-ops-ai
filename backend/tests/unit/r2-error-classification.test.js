import { describe, expect, it } from 'vitest';
import { classifyError } from '../../src/domain/engines/error-classification.engine.js';

describe('error classification engine', () => {
  it('does not classify solely from HTTP status codes', () => {
    const result = classifyError({ statusCode: 500 });
    expect(result.category).toBe('UNKNOWN');
    expect(result.signalsUsed).toContain('status_code_ignored_as_sole_signal');
  });

  it('classifies user-side errors without creating infrastructure incidents', () => {
    const result = classifyError({
      statusCode: 400,
      logSignals: ['invalid_argument: missing field'],
    });
    expect(result.category).toBe('USER_ERROR');
    expect(result.createsInfrastructureIncident).toBe(false);
  });

  it('classifies mesh rate-limit shedding as MESH_TRAFFIC_EVENT', () => {
    const result = classifyError({
      meshRejected: true,
      logSignals: ['rate_limit_shedding'],
    });
    expect(result.category).toBe('MESH_TRAFFIC_EVENT');
    expect(result.createsInfrastructureIncident).toBe(true);
  });

  it('classifies connection pool / deadline signals as INTERNAL_SYSTEM_ERROR', () => {
    const result = classifyError({
      logSignals: ['connection pool overflow upstream unavailable'],
    });
    expect(result.category).toBe('INTERNAL_SYSTEM_ERROR');
  });
});
