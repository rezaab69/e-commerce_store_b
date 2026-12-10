import { describe, expect, it } from 'vitest';

import { trustedHtml } from './sections.ts';

describe('trustedHtml', () => {
  it('marks sanitized HTML for RichText, unchanged', () => {
    expect(trustedHtml('<p>x</p>')).toBe('<p>x</p>');
  });
});
