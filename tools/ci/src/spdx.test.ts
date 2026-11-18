import { describe, expect, it } from 'vitest';

import { parseLicenseExpression, permits } from './spdx.ts';

describe('parseLicenseExpression', () => {
  it('reads a single license identifier', () => {
    expect(parseLicenseExpression('MIT')).toEqual({ kind: 'license', id: 'MIT' });
  });

  it('reads alternatives in parentheses', () => {
    expect(parseLicenseExpression('(MIT OR CC0-1.0)')).toEqual({
      kind: 'or',
      operands: [
        { kind: 'license', id: 'MIT' },
        { kind: 'license', id: 'CC0-1.0' },
      ],
    });
  });

  it('binds AND tighter than OR, as SPDX defines', () => {
    expect(parseLicenseExpression('MIT OR Apache-2.0 AND LGPL-3.0-or-later')).toEqual({
      kind: 'or',
      operands: [
        { kind: 'license', id: 'MIT' },
        {
          kind: 'and',
          operands: [
            { kind: 'license', id: 'Apache-2.0' },
            { kind: 'license', id: 'LGPL-3.0-or-later' },
          ],
        },
      ],
    });
  });

  it('keeps a license and its exception together', () => {
    expect(parseLicenseExpression('Apache-2.0 WITH LLVM-exception')).toEqual({
      kind: 'license',
      id: 'Apache-2.0 WITH LLVM-exception',
    });
  });

  it('accepts operators in lower case, as some packages write them', () => {
    expect(parseLicenseExpression('MIT or ISC')).toEqual({
      kind: 'or',
      operands: [
        { kind: 'license', id: 'MIT' },
        { kind: 'license', id: 'ISC' },
      ],
    });
  });

  it('flattens a chain of the same operator', () => {
    expect(parseLicenseExpression('MIT AND ISC AND 0BSD')).toEqual({
      kind: 'and',
      operands: [
        { kind: 'license', id: 'MIT' },
        { kind: 'license', id: 'ISC' },
        { kind: 'license', id: '0BSD' },
      ],
    });
  });

  it.each([
    '',
    '   ',
    'SEE LICENSE IN LICENSE.md',
    '(MIT',
    'MIT)',
    'MIT OR',
    'OR MIT',
    'MIT WITH',
    'MIT ISC',
    '()',
  ])('returns undefined for %j, which is not an SPDX expression', (text) => {
    expect(parseLicenseExpression(text)).toBeUndefined();
  });
});

describe('permits', () => {
  const allowed = new Set(['MIT', 'ISC']);

  function check(text: string): boolean {
    const expression = parseLicenseExpression(text);
    if (expression === undefined) throw new Error(`unparsable test input ${text}`);
    return permits(expression, allowed);
  }

  it('permits an allowed license and refuses any other', () => {
    expect(check('MIT')).toBe(true);
    expect(check('GPL-3.0-only')).toBe(false);
  });

  it('permits a choice when one alternative is allowed', () => {
    expect(check('GPL-3.0-only OR MIT')).toBe(true);
    expect(check('GPL-3.0-only OR AGPL-3.0-only')).toBe(false);
  });

  it('permits a combination only when every part is allowed', () => {
    expect(check('MIT AND ISC')).toBe(true);
    expect(check('MIT AND LGPL-3.0-or-later')).toBe(false);
  });

  it('treats a license with an exception as its own identifier', () => {
    expect(check('MIT WITH Some-exception')).toBe(false);
    expect(
      permits(
        { kind: 'license', id: 'MIT WITH Some-exception' },
        new Set(['MIT WITH Some-exception']),
      ),
    ).toBe(true);
  });
});
