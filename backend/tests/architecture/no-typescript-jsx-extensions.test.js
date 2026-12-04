import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './import-scanner.js';

const FORBIDDEN_EXT = new Set(['.ts', '.tsx', '.jsx']);

/**
 * @param {string} dir
 * @returns {string[]}
 */
function walk(dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }
  /** @type {string[]} */
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.git' ||
      entry.name === 'coverage'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

describe('file extension policy', () => {
  it('contains no .ts, .tsx, or .jsx application source files', () => {
    const roots = [
      path.join(REPO_ROOT, 'frontend'),
      path.join(REPO_ROOT, 'backend'),
    ];
    const offenders = roots
      .flatMap((root) => walk(root))
      .filter((file) => FORBIDDEN_EXT.has(path.extname(file)))
      .map((file) => path.relative(REPO_ROOT, file));

    expect(offenders).toEqual([]);
  });
});
