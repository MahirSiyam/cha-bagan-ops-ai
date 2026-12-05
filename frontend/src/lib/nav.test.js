import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, navSections } from './nav.js';

describe('navigation', () => {
  it('includes all required sidebar destinations', () => {
    const paths = NAV_ITEMS.map((i) => i.to);
    for (const required of [
      '/',
      '/monitoring',
      '/mesh',
      '/slo',
      '/incidents',
      '/evidence',
      '/remediation',
      '/review',
      '/verification',
      '/audit',
      '/simulation',
      '/settings',
      '/telemetry-health',
    ]) {
      expect(paths).toContain(required);
    }
  });

  it('groups into sections', () => {
    const sections = navSections();
    expect(sections.length).toBeGreaterThanOrEqual(3);
    expect(sections.every((s) => s.items.length > 0)).toBe(true);
  });
});
