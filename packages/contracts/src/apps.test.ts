import { describe, expect, it } from 'vitest';

import { AdminMessage, AppMessage } from './app-bridge.ts';
import { AuthorizationRequest, CreateAppRequest, topicsWithin } from './apps.ts';
import { APP_CODE_PATTERN, APP_REFRESH_TOKEN_PATTERN } from './oauth.ts';

const app = {
  name: 'Loyalty',
  permissions: ['orders:read'],
  redirectUrls: ['https://loyalty.example.com/callback'],
};

const accepts = (changes: object): boolean =>
  CreateAppRequest.safeParse({ ...app, ...changes }).success;

describe('an app’s definition', () => {
  it.each([
    'https://loyalty.example.com/callback?from=sb',
    'http://localhost:3400/callback',
    'http://127.0.0.1/callback',
  ])('may send people back to %s', (url) => {
    expect(accepts({ redirectUrls: [url] })).toBe(true);
  });

  it.each([
    'http://loyalty.example.com/callback',
    'https://loyalty.example.com/callback#token',
    'https://user:secret@loyalty.example.com/',
    'javascript:alert(1)',
    'http://localhost.evil.example/',
    'loyalty://callback',
    '/callback',
  ])('may not send people back to %s', (url) => {
    expect(accepts({ redirectUrls: [url] })).toBe(false);
  });

  it('cannot ask for what only people do', () => {
    expect(accepts({ permissions: ['staff:manage'] })).toBe(false);
    expect(accepts({ permissions: ['apps:manage'] })).toBe(false);
    expect(accepts({ permissions: [] })).toBe(false);
  });

  it('is embedded from a public https address, never from a number or a script', () => {
    expect(accepts({ embedUrl: 'https://loyalty.example.com/admin' })).toBe(true);
    expect(accepts({ embedUrl: 'https://127.0.0.1/admin' })).toBe(false);
    expect(accepts({ embedUrl: 'http://loyalty.example.com/admin' })).toBe(false);
    expect(accepts({ embedUrl: 'javascript:alert(1)' })).toBe(false);
  });

  it('adds to pages from public addresses, each under a handle of its own (ADR-030)', () => {
    const block = {
      kind: 'block',
      handle: 'size-guide',
      name: 'Size guide',
      url: 'https://loyalty.example.com/guide',
      consent: 'none',
    };
    const pixel = { ...block, kind: 'pixel', handle: 'ads', consent: 'marketing' };
    const adds = (...extensions: object[]) => accepts({ extensions });
    expect(adds(block, pixel, { ...block, kind: 'embed', handle: 'chat' })).toBe(true);
    // Whoever hears what a visitor does needs their consent; a block is part of the page.
    expect(adds({ ...pixel, consent: 'none' })).toBe(false);
    expect(adds({ ...block, consent: 'analytics' })).toBe(false);
    expect(adds(block, { ...pixel, handle: block.handle })).toBe(false);
    expect(adds({ ...block, handle: 'Size guide' })).toBe(false);
    expect(adds({ ...block, url: 'http://loyalty.example.com/guide' })).toBe(false);
    expect(adds({ ...block, url: 'https://127.0.0.1/guide' })).toBe(false);
    const many = Array.from({ length: 11 }, (_, n) => ({ ...block, handle: `b-${String(n)}` }));
    expect(adds(...many.slice(1))).toBe(true);
    expect(adds(...many)).toBe(false);
  });

  it('hears only of topics whose data it may read', () => {
    expect(topicsWithin(['customer.created', 'order.paid'], ['orders:read'])).toEqual([
      'order.paid',
    ]);
  });
});

describe('an authorization request', () => {
  const request = {
    clientId: 'app_01jgk9c1w8e3tr6b5q2x7y4z0a',
    redirectUri: 'https://loyalty.example.com/callback',
    codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    codeChallengeMethod: 'S256',
  };

  it('needs PKCE with S256', () => {
    expect(AuthorizationRequest.safeParse(request).success).toBe(true);
    expect(
      AuthorizationRequest.safeParse({ ...request, codeChallengeMethod: 'plain' }).success,
    ).toBe(false);
    expect(AuthorizationRequest.safeParse({ ...request, codeChallenge: 'short' }).success).toBe(
      false,
    );
  });
});

describe('codes and refresh tokens', () => {
  it('name their store, and are not taken for each other', () => {
    const rest = `${'0'.repeat(32)}_${'a'.repeat(43)}`;
    expect(APP_CODE_PATTERN.exec(`sbc_${rest}`)?.[1]).toBe('0'.repeat(32));
    expect(APP_REFRESH_TOKEN_PATTERN.test(`sbc_${rest}`)).toBe(false);
  });
});

describe('the bridge', () => {
  it.each(['/products', '/orders?status=paid&page=2', '/products/prod_01jgk9c1w8e3tr6b5q2x7y4z0a'])(
    'lets a page lead to %s',
    (path) => {
      expect(AppMessage.safeParse({ sb: 1, type: 'navigate', path }).success).toBe(true);
    },
  );

  it.each([
    'https://evil.example/',
    '//evil.example/',
    'javascript:alert(1)',
    '/../../account',
    '/a/..',
    '/\\evil.example',
    'products',
  ])('does not let a page lead to %s', (path) => {
    expect(AppMessage.safeParse({ sb: 1, type: 'navigate', path }).success).toBe(false);
  });

  it('knows no other message, and nothing beside what one holds', () => {
    expect(AppMessage.safeParse({ sb: 1, type: 'read-cookies' }).success).toBe(false);
    expect(AppMessage.safeParse({ sb: 1, type: 'ready', html: '<b>' }).success).toBe(false);
    expect(AdminMessage.safeParse({ sb: 1, type: 'refused', id: 'a' }).success).toBe(true);
  });
});
