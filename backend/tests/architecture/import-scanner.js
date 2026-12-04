import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKEND_ROOT = path.resolve(__dirname, '../..');
export const REPO_ROOT = path.resolve(BACKEND_ROOT, '..');
export const FRONTEND_SRC = path.join(REPO_ROOT, 'frontend', 'src');
export const BACKEND_SRC = path.join(BACKEND_ROOT, 'src');

const IMPORT_RE =
  /(?:import|export)\s+(?:[^'"\n]+?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

/**
 * @param {string} dir
 * @returns {string[]}
 */
export function listJsFiles(dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }

  /** @type {string[]} */
  const results = [];

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }

  return results;
}

/**
 * @param {string} filePath
 * @returns {string[]}
 */
export function extractImports(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  /** @type {string[]} */
  const imports = [];
  for (const match of source.matchAll(IMPORT_RE)) {
    const spec = match[1] ?? match[2];
    if (spec) {
      imports.push(spec);
    }
  }
  return imports;
}

/**
 * @param {string} fromFile
 * @param {string} specifier
 * @returns {string | null}
 */
export function resolveRelativeImport(fromFile, specifier) {
  if (!specifier.startsWith('.')) {
    return null;
  }
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.js`,
    path.join(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return base;
}

/**
 * @param {string} filePath
 * @returns {'domain'|'application'|'interfaces'|'infrastructure'|'bootstrap'|'config'|'other'}
 */
export function layerOf(filePath) {
  const rel = path.relative(BACKEND_SRC, filePath).replace(/\\/g, '/');
  if (rel.startsWith('domain/')) return 'domain';
  if (rel.startsWith('application/')) return 'application';
  if (rel.startsWith('interfaces/')) return 'interfaces';
  if (rel.startsWith('infrastructure/')) return 'infrastructure';
  if (rel.startsWith('bootstrap/')) return 'bootstrap';
  if (rel.startsWith('config/')) return 'config';
  return 'other';
}

export const FORBIDDEN_DOMAIN_PACKAGES = [
  'express',
  'cors',
  'pg',
  'zod',
  '@supabase',
  '@opentelemetry',
  'prom-client',
  'pino',
  'pino-http',
  'openai',
  'anthropic',
  'node:http',
  'node:https',
  'http',
  'https',
];
