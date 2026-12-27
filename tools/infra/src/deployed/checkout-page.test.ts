import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { checkoutProblems } from './checkout-page.ts';

const SCRIPT = 'document.title;';
const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
const POLICY = [
  "default-src 'none'",
  `style-src ${hash('a{}')}`,
  `script-src ${hash(SCRIPT)}`,
  'img-src https://cdn.stores.example',
  "font-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const page = (html = '', changes: Readonly<Record<string, string>> = {}) => ({
  html: `<form method="post" action="/checkout/shipping"></form><script>${SCRIPT}</script>${html}`,
  headers: new Headers({
    'content-security-policy': POLICY,
    'cache-control': 'private, no-store',
    'strict-transport-security': 'max-age=63072000',
    'x-content-type-options': 'nosniff',
    ...changes,
  }),
});

describe('the live checkout (P7.8.5; PCI DSS 11.6.1)', () => {
  it('is what it was made to be', () => {
    expect(checkoutProblems(page())).toEqual([]);
  });

  it.each([
    ['a script of somebody else', page('<script src="https://evil.example/x.js"></script>')],
    ['a script written into it', page('<script>steal()</script>')],
    ['a form that leads elsewhere', page('<form action="https://evil.example/">')],
    ['a form that hides where it leads', page('<form action=//evil.example/>')],
    [
      'a script source beside ours',
      page('', { 'content-security-policy': POLICY.replace('script-src', 'script-src https:') }),
    ],
    [
      'a directive of its own',
      page('', { 'content-security-policy': `${POLICY}; connect-src https://evil.example` }),
    ],
    [
      'no word about forms',
      page('', { 'content-security-policy': POLICY.replace("form-action 'self'; ", '') }),
    ],
    ['no policy', page('', { 'content-security-policy': '' })],
    ['a page that is kept', page('', { 'cache-control': 'public' })],
    ['no transport security', page('', { 'strict-transport-security': 'max-age=0' })],
  ])('is reported with %s', (_case, changed) => {
    expect(checkoutProblems(changed)).not.toEqual([]);
  });
});
