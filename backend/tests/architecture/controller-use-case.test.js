import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BACKEND_SRC, extractImports, listJsFiles } from './import-scanner.js';

const controllersDir = path.join(BACKEND_SRC, 'interfaces', 'http', 'controllers');
const routesDir = path.join(BACKEND_SRC, 'interfaces', 'http', 'routes');

describe('controllers do not bypass use cases', () => {
  it('does not import pg, repositories, or infrastructure database modules', () => {
    const files = [...listJsFiles(controllersDir), ...listJsFiles(routesDir)];
    /** @type {string[]} */
    const violations = [];

    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      for (const spec of extractImports(file)) {
        const normalized = spec.replace(/\\/g, '/');
        if (
          normalized === 'pg' ||
          normalized.includes('/infrastructure/database/') ||
          normalized.includes('incident-repository') && !normalized.includes('/ports/')
        ) {
          violations.push(`${path.relative(BACKEND_SRC, file)} → ${spec}`);
        }
      }

      if (/\bfrom\s+['"]pg['"]/.test(source) || /\bnew\s+Pool\b/.test(source)) {
        violations.push(`${path.relative(BACKEND_SRC, file)} uses pg directly`);
      }
    }

    expect(violations).toEqual([]);
  });
});
