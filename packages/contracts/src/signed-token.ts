// Signed tokens between processes of the platform (security §5.3): the storefront server's service
// token, and the preview token of a draft theme. `v1.<key id>.<payload>.<mac>`: the payload is
// base64url JSON, the MAC an HMAC-SHA256 over the audience and everything before it, so a token
// made for one purpose never passes for another. A token is signed, not encrypted: it holds no
// secret. Keys come as a ring, newest first: the first signs, every one verifies, so a key is
// rotated by adding the new one in front and removing the old one once its tokens have expired.
//
// A module of its own (`@sb/contracts/signed-token`), since it needs Node.js: browsers hold no key.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { invariant } from '@sb/core';
import { z } from 'zod';

export interface SigningKey {
  readonly id: string;
  readonly secret: Buffer;
}

/** The keys of one purpose, the signing key first; never empty. */
export type KeyRing = readonly [SigningKey, ...SigningKey[]];

/** `<id>:<hex>[,<id>:<hex>…]`, each secret at least 32 bytes. */
export const KEY_RING_PATTERN =
  /^[a-z0-9-]{1,32}:(?:[0-9a-f]{2}){32,}(?:,[a-z0-9-]{1,32}:(?:[0-9a-f]{2}){32,})*$/;

/**
 * Reads a key ring from configuration.
 *
 * @throws {InvariantError} when it does not match `KEY_RING_PATTERN`, or names a key twice. The
 *   message never contains a secret.
 */
export function parseKeyRing(value: string): KeyRing {
  invariant(KEY_RING_PATTERN.test(value), 'A key ring is <id>:<hex>, at least 32 bytes a key');
  const keys = value.split(',').map((entry): SigningKey => {
    const separator = entry.indexOf(':');
    return {
      id: entry.slice(0, separator),
      secret: Buffer.from(entry.slice(separator + 1), 'hex'),
    };
  });
  invariant(new Set(keys.map(({ id }) => id)).size === keys.length, 'A key ring repeats a key id');
  // Verified boundary: the pattern has at least one entry.
  return keys as unknown as KeyRing;
}

const VERSION = 'v1';

/** Tokens longer than this are refused unread. */
const TOKEN_MAX_LENGTH = 2_048;

/** How far the clocks of two processes may differ. */
const CLOCK_SKEW_SECONDS = 30;

const Envelope = z.object({ iat: z.int(), exp: z.int(), claims: z.unknown() });

function macOf(secret: Buffer, audience: string, signed: string): Buffer {
  return createHmac('sha256', secret).update(`${audience}\n${signed}`).digest();
}

function secondsOf(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

export interface TokenPurpose<T> {
  /** Who the token is for, part of what is signed. */
  readonly audience: string;
  readonly claims: z.ZodType<T>;
  readonly lifetimeSeconds: number;
}

export function signToken<T>(
  purpose: TokenPurpose<T>,
  keys: KeyRing,
  claims: T,
  now: Date,
): string {
  const [key] = keys;
  const iat = secondsOf(now);
  const payload = Buffer.from(
    JSON.stringify({ iat, exp: iat + purpose.lifetimeSeconds, claims }),
    'utf8',
  ).toString('base64url');
  const signed = `${VERSION}.${key.id}.${payload}`;
  return `${signed}.${macOf(key.secret, purpose.audience, signed).toString('base64url')}`;
}

/**
 * The claims of a token made for `purpose` by a key of the ring and valid at `now`; `null` for
 * anything else, without saying why.
 */
export function verifyToken<T>(
  purpose: TokenPurpose<T>,
  keys: KeyRing,
  token: string,
  now: Date,
): T | null {
  if (token.length > TOKEN_MAX_LENGTH) return null;
  const [version, keyId, payload, mac, ...rest] = token.split('.');
  if (version !== VERSION || payload === undefined || mac === undefined || rest.length > 0) {
    return null;
  }
  const key = keys.find(({ id }) => id === keyId);
  if (key === undefined) return null;
  const expected = macOf(key.secret, purpose.audience, `${version}.${key.id}.${payload}`);
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const envelope = Envelope.safeParse(raw);
  if (!envelope.success) return null;
  const at = secondsOf(now);
  const { iat, exp } = envelope.data;
  // A lifetime longer than the purpose allows was not issued by this code.
  if (at >= exp || iat > at + CLOCK_SKEW_SECONDS || exp - iat > purpose.lifetimeSeconds) {
    return null;
  }
  const claims = purpose.claims.safeParse(envelope.data.claims);
  return claims.success ? claims.data : null;
}

/**
 * What the storefront server asserts (API design §4): the host a shopper's request came to, which
 * the API resolves to a store, or the store it has already resolved.
 */
export const ServiceClaims = z.union([
  z.strictObject({ host: z.string().min(1).max(253) }),
  z.strictObject({ storeId: z.string().min(1).max(64) }),
]);

export type ServiceClaims = z.output<typeof ServiceClaims>;

/** `Authorization: Bearer <token>` of the storefront server: five minutes (security §5.3). */
export const SERVICE_TOKEN: TokenPurpose<ServiceClaims> = Object.freeze({
  audience: 'sb-storefront-api',
  claims: ServiceClaims,
  lifetimeSeconds: 300,
});
