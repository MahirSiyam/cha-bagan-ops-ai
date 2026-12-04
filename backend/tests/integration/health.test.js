import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createContainer } from '../../src/bootstrap/container.js';
import { createApp } from '../../src/app.js';

describe('health endpoints', () => {
  const container = createContainer({
    NODE_ENV: 'test',
    PORT: '3001',
    HOST: '127.0.0.1',
    LOG_LEVEL: 'silent',
    CORS_ORIGINS: 'http://localhost:5173',
    READINESS_REQUIRE_DATABASE: 'false',
  });
  const app = createApp(container);

  afterAll(async () => {
    await container.dispose();
  });

  it('GET /api/health/live returns ok', async () => {
    const response = await request(app).get('/api/health/live');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
  });

  it('GET /api/health/ready returns ready when database not required', async () => {
    const response = await request(app).get('/api/health/ready');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ready');
    expect(response.body.dependencies.database).toBeDefined();
  });
});
