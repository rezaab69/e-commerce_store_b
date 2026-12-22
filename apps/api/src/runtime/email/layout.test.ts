import { describe, expect, it } from 'vitest';

import { renderEmailLayout } from './layout.ts';

const content = {
  locale: 'en',
  title: 'Verify your email address',
  paragraphs: ['Hello <Ada> & co,', 'Confirm the address of your account.'],
  action: { label: 'Verify email address', url: 'https://admin.example.com/verify#token=a&b' },
  linkHint: 'If the button does not work, open this address:',
  footer: 'You receive this email because of your account.',
};

describe('renderEmailLayout (P1.1.6)', () => {
  it('writes an HTML and a plain-text body with the same content', () => {
    const { html, text } = renderEmailLayout(content);

    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(html).toContain('<title>Verify your email address</title>');
    expect(html).toContain('href="https://admin.example.com/verify#token=a&amp;b"');
    expect(text).toBe(
      [
        'Hello <Ada> & co,',
        '',
        'Confirm the address of your account.',
        '',
        'Verify email address: https://admin.example.com/verify#token=a&b',
        '',
        '--',
        'You receive this email because of your account.',
        '',
      ].join('\n'),
    );
  });

  it('escapes every text it is given, so a name cannot inject markup', () => {
    const { html } = renderEmailLayout(content);

    expect(html).toContain('Hello &lt;Ada&gt; &amp; co,');
    expect(html).not.toContain('<Ada>');
  });

  it('lays out right-to-left languages right to left, with logical alignment', () => {
    const { html } = renderEmailLayout({ ...content, locale: 'ar' });

    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).not.toMatch(/text-align:\s*(left|right)/);
  });

  it('shows a one-time code left to right, whatever the language', () => {
    const { html, text } = renderEmailLayout({
      ...content,
      locale: 'ar',
      action: undefined,
      code: '012345',
    });

    expect(html).toMatch(/<p dir="ltr"[^>]*>012345<\/p>/);
    expect(text).toContain('\n\n012345\n\n--\n');
  });

  it('leaves out the button when there is no action', () => {
    const { html, text } = renderEmailLayout({ ...content, action: undefined });

    expect(html).not.toContain('<a ');
    expect(text).not.toContain('https://');
  });
});
