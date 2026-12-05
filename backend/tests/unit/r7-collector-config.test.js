import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('R7 collector configuration', () => {
  it('configures OTLP, prometheus receiver, required processors and separate pipelines', () => {
    const yaml = readFileSync(path.join(root, 'observability/otel/otel-collector.yaml'), 'utf8');
    expect(yaml).toMatch(/receivers:[\s\S]*otlp:/);
    expect(yaml).toMatch(/protocols:[\s\S]*grpc:/);
    expect(yaml).toMatch(/protocols:[\s\S]*http:/);
    expect(yaml).toMatch(/prometheus:/);
    expect(yaml).toMatch(/memory_limiter:/);
    expect(yaml).toMatch(/batch:/);
    expect(yaml).toMatch(/resource:/);
    expect(yaml).toMatch(/transform\/traces:/);
    expect(yaml).toMatch(/tail_sampling:/);
    expect(yaml).toMatch(/pipelines:[\s\S]*traces:[\s\S]*tail_sampling/);
    expect(yaml).toMatch(/pipelines:[\s\S]*metrics:/);
    expect(yaml).toMatch(/pipelines:[\s\S]*logs:/);
    expect(yaml).toMatch(/health_check:/);
    // Avoid recursive scrape of the collector exporter from the receiver.
    expect(yaml).not.toMatch(/targets:\s*\[['"]otel-collector:8889['"]\]/);
  });

  it('pins compose images and exposes collector health + OTLP ports', () => {
    const compose = readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
    expect(compose).toMatch(/otel\/opentelemetry-collector-contrib:0\.114\.0/);
    expect(compose).toMatch(/prom\/prometheus:v2\.55\.1/);
    expect(compose).toMatch(/grafana\/loki:3\.2\.1/);
    expect(compose).toMatch(/grafana\/tempo:2\.6\.1/);
    expect(compose).toMatch(/'4317:4317'/);
    expect(compose).toMatch(/'4318:4318'/);
    expect(compose).toMatch(/'13133:13133'/);
  });
});
