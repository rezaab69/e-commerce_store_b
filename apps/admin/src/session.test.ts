import { describe, expect, it } from 'vitest';

import { safeRedirect, signInSearch, tokenFromHash } from './session.ts';

describe('safeRedirect', () => {
  it('follows paths of the admin', () => {
    expect(safeRedirect('/stores/store_1/settings?tab=a#b')).toBe(
      '/stores/store_1/settings?tab=a#b',
    );
  });

  it.each([
    ['another site', 'https://evil.example/'],
    ['a protocol-relative address', '//evil.example/'],
    ['a backslash trick', '/\\evil.example'],
    ['a relative path', 'stores'],
    ['nothing', undefined],
  ])('refuses %s', (_case, value) => {
    expect(safeRedirect(value)).toBeUndefined();
  });
});

describe('signInSearch', () => {
  it('reads what it knows and drops what it does not', () => {
    expect(
      signInSearch.parse({ redirect: '/x', expired: true, notice: 'verified', email: 'a@b.c' }),
    ).toEqual({ redirect: '/x', expired: true, notice: 'verified', email: 'a@b.c' });
    expect(signInSearch.parse({ notice: 'hacked', expired: 'yes' })).toEqual({});
  });
});

describe('tokenFromHash', () => {
  it('reads the token of an emailed link from the fragment', () => {
    expect(tokenFromHash('#token=abc.def')).toBe('abc.def');
    expect(tokenFromHash('token=abc')).toBe('abc');
  });

  it('has none when the fragment lacks it', () => {
    expect(tokenFromHash('')).toBeNull();
    expect(tokenFromHash('#token=')).toBeNull();
    expect(tokenFromHash('#other=1')).toBeNull();
  });
});
