import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BACKEND_SRC,
  extractImports,
  layerOf,
  listJsFiles,
  resolveRelativeImport,
} from './import-scanner.js';

/** Allowed dependency directions between layers. */
const ALLOWED = {
  domain: new Set(['domain']),
  application: new Set(['application', 'domain']),
  interfaces: new Set(['interfaces', 'application', 'domain', 'config']),
  infrastructure: new Set(['infrastructure', 'application', 'domain', 'config']),
  bootstrap: new Set([
    'bootstrap',
    'application',
    'domain',
    'interfaces',
    'infrastructure',
    'config',
  ]),
  config: new Set(['config']),
  other: new Set([
    'other',
    'domain',
    'application',
    'interfaces',
    'infrastructure',
    'bootstrap',
    'config',
  ]),
};

describe('layer dependency graph', () => {
  it('has no forbidden cross-layer imports or cycles across layer roots', () => {
    const files = listJsFiles(BACKEND_SRC).filter(
      (file) => path.basename(file) !== 'server.js',
    );

    /** @type {Map<string, Set<string>>} */
    const layerEdges = new Map();
    /** @type {string[]} */
    const violations = [];

    for (const file of files) {
      const fromLayer = layerOf(file);
      if (fromLayer === 'other' && path.basename(file) === 'app.js') {
        // app.js is composition-adjacent HTTP wiring; treat as interfaces-facing
      }

      for (const spec of extractImports(file)) {
        const resolved = resolveRelativeImport(file, spec);
        if (!resolved || !resolved.startsWith(BACKEND_SRC)) {
          continue;
        }
        const toLayer = layerOf(resolved);
        const effectiveFrom =
          path.basename(file) === 'app.js' ? 'bootstrap' : fromLayer;

        if (!layerEdges.has(effectiveFrom)) {
          layerEdges.set(effectiveFrom, new Set());
        }
        layerEdges.get(effectiveFrom)?.add(toLayer);

        const allowed = ALLOWED[effectiveFrom] ?? ALLOWED.other;
        if (!allowed.has(toLayer)) {
          violations.push(
            `${path.relative(BACKEND_SRC, file)} (${effectiveFrom}) → ${toLayer} via ${spec}`,
          );
        }
      }
    }

    // Detect cycles among domain/application/interfaces/infrastructure (bootstrap may depend on all)
    const nodes = ['domain', 'application', 'interfaces', 'infrastructure'];
    const visiting = new Set();
    const visited = new Set();

    /**
     * @param {string} node
     * @param {string[]} stack
     */
    function dfs(node, stack) {
      if (visiting.has(node)) {
        violations.push(`cycle: ${[...stack, node].join(' -> ')}`);
        return;
      }
      if (visited.has(node)) {
        return;
      }
      visiting.add(node);
      for (const next of layerEdges.get(node) ?? []) {
        if (!nodes.includes(next)) {
          continue;
        }
        // ignore self edges
        if (next === node) {
          continue;
        }
        dfs(next, [...stack, node]);
      }
      visiting.delete(node);
      visited.add(node);
    }

    for (const node of nodes) {
      dfs(node, []);
    }

    expect(violations).toEqual([]);
  });
});
