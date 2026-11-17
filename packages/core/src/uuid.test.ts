import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { InvariantError } from './errors.ts';
import { err, ok, unwrap } from './result.ts';
import { isUuid, parseUuid, uuidFromBytes, uuidToBytes } from './uuid.ts';

const SAMPLE = '01890a5d-ac96-774b-bcce-b302099a8057';

describe('isUuid', () => {
  it('accepts the canonical lowercase form', () => {
    expect(isUuid(SAMPLE)).toBe(true);
  });

  it.each([
    SAMPLE.toUpperCase(),
    `{${SAMPLE}}`,
    SAMPLE.replaceAll('-', ''),
    SAMPLE.slice(0, -1),
    `${SAMPLE} `,
    `g${SAMPLE.slice(1)}`,
    '',
  ])('rejects %j', (value) => {
    expect(isUuid(value)).toBe(false);
  });

  it('rejects values that are not strings', () => {
    expect(isUuid(42)).toBe(false);
    expect(isUuid(null)).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
});

describe('parseUuid', () => {
  it('accepts a canonical UUID', () => {
    expect(parseUuid(SAMPLE)).toEqual(ok(SAMPLE));
  });

  it('normalizes uppercase hex digits to lowercase', () => {
    expect(parseUuid(SAMPLE.toUpperCase())).toEqual(ok(SAMPLE));
  });

  it('reports malformed input', () => {
    expect(parseUuid('not-a-uuid')).toEqual(err('invalid_uuid'));
  });
});

describe('uuidToBytes and uuidFromBytes', () => {
  it('order the bytes most significant first', () => {
    const bytes = uuidToBytes(unwrap(parseUuid(SAMPLE)));
    expect(bytes).toHaveLength(16);
    expect(bytes[0]).toBe(0x01);
    expect(bytes[1]).toBe(0x89);
    expect(bytes[15]).toBe(0x57);
  });

  it('round-trip any 16 bytes', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 16, maxLength: 16 }), (bytes) => {
        const uuid = uuidFromBytes(bytes);
        expect(isUuid(uuid)).toBe(true);
        expect(uuidToBytes(uuid)).toEqual(bytes);
      }),
    );
  });

  it('refuse a byte array that is not 16 bytes long', () => {
    expect(() => uuidFromBytes(new Uint8Array(15))).toThrow(InvariantError);
  });
});
