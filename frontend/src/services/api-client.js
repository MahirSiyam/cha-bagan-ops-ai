const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string }} [meta]
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = meta.status;
    this.code = meta.code;
  }
}

/**
 * @param {string} path
 * @param {{
 *   accessToken?: string,
 *   method?: string,
 *   body?: unknown,
 *   signal?: AbortSignal,
 * }} [options]
 */
export async function apiFetch(path, options = {}) {
  /** @type {Record<string, string>} */
  const headers = {
    Accept: 'application/json',
  };
  if (options.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });

  if (!response.ok) {
    let message = `Request failed: ${response.status}`;
    let code = 'REQUEST_ERROR';
    try {
      const payload = await response.json();
      if (payload?.error?.message) message = payload.error.message;
      if (payload?.error?.code) code = payload.error.code;
    } catch {
      // ignore parse errors
    }
    throw new ApiError(message, { status: response.status, code });
  }

  if (response.status === 204) return null;
  return response.json();
}
