import { describe, expect, it } from 'vitest';

import { hintOf, methodIssues } from './method.ts';

const GATEWAY = { currencies: ['IRR'], manual: false };
const MANUAL = { currencies: null, manual: true };
const none = { enabled: false, credentials: false, instructions: false };
const codes = (...args: Parameters<typeof methodIssues>) =>
  methodIssues(...args).map(({ path, code }) => `${path}:${code}`);

describe('payment methods', () => {
  it('shows only the end of a credential', () => {
    expect(hintOf('1344b5d4-0048-11e8-94db-005056a205be')).toBe('05be');
  });

  it('enables a gateway only in a currency it takes', () => {
    expect(codes(GATEWAY, { ...none, enabled: true }, 'IRR')).toEqual([]);
    expect(codes(GATEWAY, { ...none, enabled: true }, 'EUR')).toEqual([
      'enabled:unsupported_currency',
    ]);
    // A merchant can prepare it first.
    expect(codes(GATEWAY, { ...none, credentials: true }, 'EUR')).toEqual([]);
  });

  it('gives credentials to gateways and instructions to manual methods', () => {
    expect(codes(MANUAL, { enabled: true, credentials: false, instructions: true }, 'EUR')).toEqual(
      [],
    );
    expect(codes(MANUAL, { ...none, credentials: true }, 'EUR')).toEqual([
      'credentials:not_allowed',
    ]);
    expect(codes(GATEWAY, { ...none, instructions: true }, 'IRR')).toEqual([
      'instructions:not_allowed',
    ]);
  });
});
