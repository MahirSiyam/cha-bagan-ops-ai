const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

/**
 * @param {string} path
 */
async function getJson(path) {
  const response = await fetch(`${API_BASE}${path}`);
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }
  return response.json();
}

export function fetchLiveHealth() {
  return getJson('/api/health/live');
}

export function fetchReadyHealth() {
  return getJson('/api/health/ready');
}
