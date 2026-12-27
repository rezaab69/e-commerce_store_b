import { describe, expect, it } from 'vitest';

import { escapeHtml, platformPage } from './platform-page.ts';

describe('platformPage', () => {
  it('answers each page with its status code', () => {
    expect(platformPage('not-found', null).status).toBe(404);
    expect(platformPage('suspended', 'en').status).toBe(503);
    expect(platformPage('closed', 'en').status).toBe(410);
    expect(platformPage('not-ready', 'en').status).toBe(503);
    expect(platformPage('unreachable', null).status).toBe(503);
  });

  it('is a complete document with its heading, kept out of caches and search engines', () => {
    const page = platformPage('not-found', null);

    expect(page.body).toMatch(/^<!doctype html>\n<html lang="en" dir="ltr">/);
    expect(page.body).toContain('<h1>This store does not exist</h1>');
    expect(page.body).toContain('<meta name="robots" content="noindex">');
    expect(page.headers).toMatchObject({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
    });
    expect(page.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('says which language its text is in: the store’s when translated, the source otherwise', () => {
    expect(platformPage('suspended', 'de-DE').body).toContain('<html lang="en" dir="ltr">');
    expect(platformPage('suspended', 'fa-IR').body).toContain('<html lang="fa" dir="rtl">');
    expect(platformPage('suspended', 'en-GB').body).toContain('<html lang="en" dir="ltr">');
  });

  it('escapes what it puts into markup', () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
    );
  });
});
