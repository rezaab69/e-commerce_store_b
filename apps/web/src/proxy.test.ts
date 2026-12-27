import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { proxy } from './proxy.ts';

const visit = (path: string, language = 'fa-IR,fa;q=0.9,en;q=0.5') =>
  proxy(
    new NextRequest(`https://site.example${path}`, { headers: { 'accept-language': language } }),
  );

describe('an address without a language', () => {
  it.each([
    ['/', '/fa'],
    ['/help/orders?from=email', '/fa/help/orders?from=email'],
  ])('%s leads to %s, for this browser alone', (from, to) => {
    const response = visit(from);
    expect(response.status).toBe(307);
    // Next.js accepts nothing but a whole address.
    expect(response.headers.get('location')).toBe(`https://site.example${to}`);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('vary')).toBe('accept-language');
  });

  it('is in English for a browser that asks for neither language', () => {
    expect(visit('/', 'de').headers.get('location')).toBe('https://site.example/en');
  });
});

describe('a page', () => {
  it('allows its own scripts alone, by a nonce of its own', () => {
    const policies = [visit('/fa'), visit('/fa')].map((response) =>
      response.headers.get('content-security-policy'),
    );
    expect(policies[0]).toMatch(/'nonce-[A-Za-z0-9+/]{22}=='/);
    expect(policies[0]).not.toBe(policies[1]);
  });
});
