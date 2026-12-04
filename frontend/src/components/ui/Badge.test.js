import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SeverityBadge, StatusBadge } from './Badge.js';

describe('badges', () => {
  it('renders severity and status labels', () => {
    const sev = renderToStaticMarkup(<SeverityBadge severity="SEV-1" />);
    const st = renderToStaticMarkup(<StatusBadge status="VERIFYING" />);
    expect(sev).toContain('SEV-1');
    expect(st).toContain('VERIFYING');
  });
});
