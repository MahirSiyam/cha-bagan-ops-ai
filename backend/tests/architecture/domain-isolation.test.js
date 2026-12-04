import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BACKEND_SRC,
  FORBIDDEN_DOMAIN_PACKAGES,
  extractImports,
  listJsFiles,
} from './import-scanner.js';

const domainDir = path.join(BACKEND_SRC, 'domain');

describe('domain isolation', () => {
  it('does not import frameworks, adapters, or infrastructure', () => {
    const files = listJsFiles(domainDir);
    /** @type {string[]} */
    const violations = [];

    for (const file of files) {
      for (const spec of extractImports(file)) {
        const normalized = spec.replace(/\\/g, '/');
        if (
          FORBIDDEN_DOMAIN_PACKAGES.some(
            (pkg) => normalized === pkg || normalized.startsWith(`${pkg}/`),
          )
        ) {
          violations.push(`${path.relative(BACKEND_SRC, file)} → ${spec}`);
        }
        if (
          normalized.includes('/interfaces/') ||
          normalized.includes('/infrastructure/') ||
          normalized.includes('/bootstrap/') ||
          normalized.includes('/config/')
        ) {
          violations.push(`${path.relative(BACKEND_SRC, file)} → ${spec}`);
        }
        if (!spec.startsWith('.') && !spec.startsWith('node:')) {
          // bare non-relative imports are forbidden in domain except none
          if (!FORBIDDEN_DOMAIN_PACKAGES.some((pkg) => normalized.startsWith(pkg))) {
            violations.push(`${path.relative(BACKEND_SRC, file)} → bare import ${spec}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
