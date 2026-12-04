import { describe, expect, it } from 'vitest';
import { startTelemetryPollWorker } from '../../src/interfaces/workers/telemetry-poll.worker.js';

const logger = { info: () => {}, warn: () => {} };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('telemetry poll worker', () => {
  it('polls every target and keeps going when one target throws', async () => {
    const calls = [];
    const worker = startTelemetryPollWorker({
      intervalMs: 60_000,
      logger,
      getTargets: async () => [
        { runId: 'r', serviceId: 'a' },
        { runId: 'r', serviceId: 'b' },
      ],
      pollTelemetry: async ({ serviceId }) => {
        calls.push(serviceId);
        if (serviceId === 'a') throw new Error('boom');
        return { status: 'SUCCEEDED' };
      },
    });
    await sleep(30);
    await worker.stop();
    expect(calls).toEqual(['a', 'b']);
  });

  it('never overlaps cycles even when a cycle is slower than the interval', async () => {
    let active = 0;
    let maxActive = 0;
    let cycles = 0;
    const worker = startTelemetryPollWorker({
      intervalMs: 5,
      logger,
      getTargets: async () => [{ runId: 'r', serviceId: 'a' }],
      pollTelemetry: async () => {
        active += 1;
        cycles += 1;
        maxActive = Math.max(maxActive, active);
        await sleep(25);
        active -= 1;
        return { status: 'SUCCEEDED' };
      },
    });
    await sleep(120);
    await worker.stop();
    expect(cycles).toBeGreaterThan(1);
    expect(maxActive).toBe(1);
  });

  it('backs off a failing service with a bounded exponential delay', async () => {
    let t = 0;
    const calls = [];
    const worker = startTelemetryPollWorker({
      intervalMs: 5,
      maxBackoffMs: 1_000_000,
      logger,
      random: () => 0,
      now: () => t,
      getTargets: async () => [{ runId: 'r', serviceId: 'a' }],
      pollTelemetry: async () => {
        calls.push(t);
        return { status: 'FAILED', error: 'source down' };
      },
    });
    await sleep(60);
    // Clock is frozen at 0: after the first failure the service stays backed off.
    expect(calls).toEqual([0]);
    await worker.stop();
  });

  it('stop() waits for the in-flight cycle (graceful shutdown)', async () => {
    let finished = false;
    const worker = startTelemetryPollWorker({
      intervalMs: 60_000,
      logger,
      getTargets: async () => [{ runId: 'r', serviceId: 'a' }],
      pollTelemetry: async () => {
        await sleep(40);
        finished = true;
        return { status: 'SUCCEEDED' };
      },
    });
    await sleep(5);
    await worker.stop();
    expect(finished).toBe(true);
    expect(worker.state.running).toBe(false);
  });
});
