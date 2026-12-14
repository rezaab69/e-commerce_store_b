import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  parseKeyRing,
  SERVICE_TOKEN,
  signToken,
  type TokenPurpose,
  verifyToken,
} from './signed-token.ts';

const OLD = `old:${'ab'.repeat(32)}`;
const NEW = `new:${'cd'.repeat(32)}`;
const now = new Date('2026-12-14T12:00:00.000Z');
const later = (seconds: number) => new Date(now.getTime() + seconds * 1000);

describe('parseKeyRing', () => {
  it('reads the keys in order, the signing key first', () => {
    expect(parseKeyRing(`${NEW},${OLD}`).map(({ id }) => id)).toEqual(['new', 'old']);
  });

  it.each([
    ['nothing', ''],
    ['no identifier', 'ab'.repeat(32)],
    ['a short secret', 'new:abcd'],
    ['a repeated identifier', `${NEW},${NEW}`],
    ['a trailing comma', `${NEW},`],
  ])('refuses %s, without repeating it', (_, value) => {
    expect(() => parseKeyRing(value)).toThrow(/key ring/i);
    expect(() => parseKeyRing(value)).not.toThrow(/cdcd|abab/);
  });
});

describe('signed tokens', () => {
  const keys = parseKeyRing(NEW);
  const claims = { host: 'shop.example.com' };
  const token = signToken(SERVICE_TOKEN, keys, claims, now);

  it('gives the claims back until the token expires', () => {
    expect(verifyToken(SERVICE_TOKEN, keys, token, now)).toEqual(claims);
    expect(verifyToken(SERVICE_TOKEN, keys, token, later(299))).toEqual(claims);
    expect(verifyToken(SERVICE_TOKEN, keys, token, later(300))).toBeNull();
  });

  it('accepts a clock slightly behind, not one far behind', () => {
    expect(verifyToken(SERVICE_TOKEN, keys, token, later(-30))).toEqual(claims);
    expect(verifyToken(SERVICE_TOKEN, keys, token, later(-31))).toBeNull();
  });

  it('verifies with every key of the ring, so that keys rotate', () => {
    const signedByOld = signToken(SERVICE_TOKEN, parseKeyRing(OLD), claims, now);

    expect(verifyToken(SERVICE_TOKEN, parseKeyRing(`${NEW},${OLD}`), signedByOld, now)).toEqual(
      claims,
    );
    expect(verifyToken(SERVICE_TOKEN, keys, signedByOld, now)).toBeNull();
  });

  it('refuses a token made for another purpose', () => {
    const other: TokenPurpose<{ host: string }> = {
      audience: 'other',
      claims: z.strictObject({ host: z.string() }),
      lifetimeSeconds: 300,
    };

    expect(verifyToken(SERVICE_TOKEN, keys, signToken(other, keys, claims, now), now)).toBeNull();
  });

  it('refuses a lifetime longer than the purpose allows', () => {
    const generous = { ...SERVICE_TOKEN, lifetimeSeconds: 3_600 };

    expect(
      verifyToken(SERVICE_TOKEN, keys, signToken(generous, keys, claims, now), now),
    ).toBeNull();
  });

  it('refuses claims of another shape, though correctly signed', () => {
    const loose = { ...SERVICE_TOKEN, claims: z.any() };

    for (const wrong of [{}, { host: 1 }, { host: 'a', storeId: 'b' }, null]) {
      expect(verifyToken(SERVICE_TOKEN, keys, signToken(loose, keys, wrong, now), now)).toBeNull();
    }
  });

  it('refuses anything altered', () => {
    const [version, id, payload, mac] = token.split('.') as [string, string, string, string];
    const forged = Buffer.from(
      JSON.stringify({ iat: 0, exp: 9_999_999_999, claims: { storeId: 'store_x' } }),
    ).toString('base64url');

    for (const altered of [
      '',
      'nonsense',
      `v2.${id}.${payload}.${mac}`,
      `${version}.old.${payload}.${mac}`,
      `${version}.${id}.${forged}.${mac}`,
      `${version}.${id}.${payload}.${mac.slice(1)}`,
      `${version}.${id}.${payload}.`,
      `${version}.${id}.${payload}`,
      `${token}.more`,
      `${token}${'a'.repeat(3_000)}`,
    ]) {
      expect(verifyToken(SERVICE_TOKEN, keys, altered, now), altered).toBeNull();
    }
  });
});
