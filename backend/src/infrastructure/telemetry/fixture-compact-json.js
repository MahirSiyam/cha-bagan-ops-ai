import fs from 'node:fs/promises';
import path from 'node:path';
import { DomainError } from '../../domain/errors/domain-error.js';
import { expandCompactRows } from '../../domain/engines/telemetry-normalizer.js';

/**
 * Prefer corrected fixture when available.
 * @param {string} basePath absolute path without preferring corrected
 * @returns {Promise<{ path: string, missing: string[] }>}
 */
export async function resolveFixturePath(basePath) {
  const parsed = path.parse(basePath);
  const corrected = path.join(
    parsed.dir,
    `${parsed.name}.corrected${parsed.ext || '.json'}`,
  );
  const missing = [];

  try {
    await fs.access(corrected);
    return { path: corrected, missing };
  } catch {
    missing.push(corrected);
  }

  try {
    await fs.access(basePath);
    return { path: basePath, missing };
  } catch {
    missing.push(basePath);
    return { path: '', missing };
  }
}

/**
 * @param {string} filePath
 */
export async function loadCompactFixture(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new DomainError(`Malformed fixture JSON: ${filePath}`, {
      code: 'MALFORMED_FIXTURE',
      cause: error,
    });
  }

  if (!parsed.windowStart && !parsed.window_start) {
    throw new DomainError(`Fixture missing windowStart: ${filePath}`, {
      code: 'MALFORMED_FIXTURE',
    });
  }

  const windowStart = String(parsed.windowStart ?? parsed.window_start);
  const rows = expandCompactRows({
    columns: parsed.columns,
    rows: parsed.rows,
    windowStart,
  });

  return {
    fixtureVersion: parsed.fixtureVersion ?? parsed.fixture_version ?? null,
    scenarioCode: parsed.scenarioCode ?? parsed.scenario_code ?? null,
    source: parsed.source ?? 'FIXTURE',
    windowStart,
    filePath,
    rows,
    raw: parsed,
  };
}

/**
 * Locate official scenario artifact paths.
 * @param {{ fixturesRoot: string, scenarioCode: string, artifact: string }} input
 */
export async function locateOfficialFixture(input) {
  const scenarioDir = path.join(
    input.fixturesRoot,
    'official',
    input.scenarioCode,
  );
  const basePath = path.join(scenarioDir, `${input.artifact}.json`);
  return resolveFixturePath(basePath);
}
