import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { apiFetch, ApiError } from './api-client.js';

describe('apiFetch', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
      })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends Authorization bearer token', async () => {
    await apiFetch('/api/overview', { accessToken: 'tok-1' });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/overview$/),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer tok-1',
        }),
      }),
    );
  });

  it('throws ApiError with server message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 403,
        json: async () => ({
          error: { code: 'FORBIDDEN', message: 'Not allowed' },
        }),
      })),
    );

    await expect(apiFetch('/api/incidents')).rejects.toMatchObject({
      name: 'ApiError',
      message: 'Not allowed',
      status: 403,
      code: 'FORBIDDEN',
    });
    expect(ApiError).toBeTruthy();
  });
});
