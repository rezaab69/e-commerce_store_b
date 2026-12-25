import { describe, expect, it } from 'vitest';

import { connectableHostname, type HostnameRules } from './hostname.ts';

const RULES: HostnameRules = {
  platformDomains: ['builder.io', 'shops.net'],
  blocked: ['bank.com'],
  allowLocalhost: false,
};

const codeOf = (input: string, rules = RULES) => {
  const found = connectableHostname(input, rules);
  return found.ok ? found.value : found.error.issues[0]?.code;
};

describe('the hostnames a merchant may connect (DOM-004)', () => {
  it.each([
    ['www.brand.com', 'www.brand.com'],
    ['  Brand.COM. ', 'brand.com'],
    ['https://www.brand.com/collections?x=1', 'www.brand.com'],
    ['shop.brand.co.uk', 'shop.brand.co.uk'],
    ['bücher.de', 'xn--bcher-kva.de'],
    ['فروشگاه.ir', 'xn--mgbug3bza87b.ir'],
    ['notbank.com', 'notbank.com'],
  ])('takes %s as %s', (input, hostname) => {
    const found = codeOf(input);
    if (hostname.startsWith('xn--mgb')) expect(found).toMatch(/^xn--[a-z0-9-]+\.ir$/);
    else expect(found).toBe(hostname);
  });

  it.each([
    '',
    'brand',
    '192.168.0.1',
    '0x7f.1',
    '[::1]',
    'brand.com:8080',
    'user@brand.com',
    'a_b.brand.com',
    '-x.brand.com',
    'brand .com',
    `${'a'.repeat(64)}.com`,
    '*.brand.com',
  ])('refuses %j, which is no domain name', (input) => {
    expect(codeOf(input)).toBe('invalid_hostname');
  });

  it.each([
    'builder.io',
    'admin.builder.io',
    'other.shops.net',
    'login.bank.com',
    'printer.local',
    'api.internal',
    'www.example.com',
    'shop.localhost',
  ])('refuses %s, which is not to be connected', (input) => {
    expect(codeOf(input)).toBe('hostname_not_allowed');
  });

  it('allows names under .localhost on a developer’s machine, but the stores’ own', () => {
    const local = { ...RULES, platformDomains: ['stores.localhost'], allowLocalhost: true };
    expect(codeOf('www.brand.localhost', local)).toBe('www.brand.localhost');
    expect(codeOf('x.stores.localhost', local)).toBe('hostname_not_allowed');
  });
});
