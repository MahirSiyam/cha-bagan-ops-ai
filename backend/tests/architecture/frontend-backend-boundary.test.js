import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FRONTEND_SRC,
  extractImports,
  listJsFiles,
} from './import-scanner.js';

describe('frontend/backend boundary', () => {
  it('frontend source never imports backend implementation', () => {
    const files = listJsFiles(FRONTEND_SRC);
    /** @type {string[]} */
    const violations = [];

    for (const file of files) {
      for (const spec of extractImports(file)) {
        const normalized = spec.replace(/\\/g, '/');
        if (
          normalized.includes('backend/') ||
          normalized.includes('../backend') ||
          normalized.includes('/backend/src')
        ) {
          violations.push(`${path.relative(FRONTEND_SRC, file)} → ${spec}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
