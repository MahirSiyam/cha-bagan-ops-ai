import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BACKEND_SRC,
  extractImports,
  listJsFiles,
} from './import-scanner.js';

const applicationDir = path.join(BACKEND_SRC, 'application');

const FORBIDDEN = [
  'express',
  'cors',
  'pg',
  'zod',
  '@supabase',
  '@opentelemetry',
  'prom-client',
  'pino',
  'pino-http',
];

describe('application isolation', () => {
  it('depends only on domain and application contracts', () => {
    const files = listJsFiles(applicationDir);
    /** @type {string[]} */
    const violations = [];

    for (const file of files) {
      for (const spec of extractImports(file)) {
        const normalized = spec.replace(/\\/g, '/');

        if (
          FORBIDDEN.some(
            (pkg) => normalized === pkg || normalized.startsWith(`${pkg}/`),
          )
        ) {
          violations.push(`${path.relative(BACKEND_SRC, file)} → ${spec}`);
        }

        if (
          normalized.includes('/interfaces/') ||
          normalized.includes('/infrastructure/') ||
          normalized.includes('/bootstrap/')
        ) {
          violations.push(`${path.relative(BACKEND_SRC, file)} → ${spec}`);
        }

        if (spec.startsWith('.')) {
          const resolved = path
            .resolve(path.dirname(file), spec)
            .replace(/\\/g, '/');
          if (
            resolved.includes('/src/interfaces/') ||
            resolved.includes('/src/infrastructure/') ||
            resolved.includes('/src/bootstrap/')
          ) {
            violations.push(`${path.relative(BACKEND_SRC, file)} → ${spec}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
