import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * @param {string} dir
 * @returns {string[]}
 */
function listJs(dir) {
  /** @type {string[]} */
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJs(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

describe('frontend never connects to operational database', () => {
  it('does not reference DATABASE_URL, service role, or Postgres DSNs in src', () => {
    const files = listJs(srcRoot);
    /** @type {string[]} */
    const violations = [];

    for (const file of files) {
      if (file.endsWith('.test.js')) continue;
      const source = fs.readFileSync(file, 'utf8');
      const rel = path.relative(srcRoot, file);
      if (/DATABASE_URL|SERVICE_ROLE|postgresql:\/\//i.test(source)) {
        violations.push(rel);
      }
      // Ban PostgREST table access patterns outside comments about not doing so.
      if (/\.from\(\s*['"`]ops\.|\.from\(\s*['"`]public\./.test(source)) {
        violations.push(`${rel} (table .from)`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('keeps auth client on Auth surface in call sites', () => {
    const hook = fs.readFileSync(
      path.join(srcRoot, 'hooks', 'useAuthSession.js'),
      'utf8',
    );
    expect(hook).toContain('supabaseAuth');
    expect(hook).not.toMatch(/\.from\(/);
  });
});
