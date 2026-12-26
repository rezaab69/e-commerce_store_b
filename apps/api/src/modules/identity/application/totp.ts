// Codes of authenticator apps (security §5.1): RFC 6238 with what every app supports, HMAC-SHA-1,
// six digits and steps of 30 seconds. A code is accepted one step early or late, for clocks that
// differ, and each step only once, so that a code somebody saw cannot be used again.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const STEP_MS = 30_000;
const DIGITS = 6;
const SECRET_BYTES = 20;
/** Steps a clock may be off by, in either direction. */
const DRIFT = 1;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** A new secret in base32, as apps take it. */
export function newTotpSecret(bytes: Uint8Array = randomBytes(SECRET_BYTES)): string {
  let bits = 0;
  let value = 0;
  let encoded = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += BASE32.charAt((value >>> bits) & 31);
    }
    value &= (1 << bits) - 1;
  }
  return bits === 0 ? encoded : encoded + BASE32.charAt((value << (5 - bits)) & 31);
}

function decoded(secret: string): Buffer {
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const letter of secret) {
    value = (value << 5) | BASE32.indexOf(letter);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 255);
      value &= (1 << bits) - 1;
    }
  }
  return Buffer.from(bytes);
}

export function totpStep(now: Date): number {
  return Math.floor(now.getTime() / STEP_MS);
}

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  // nosemgrep: javascript.lang.security.audit.weak-crypto -- RFC 6238; HMAC-SHA-1 is what apps use
  const digest = createHmac('sha1', decoded(secret)).update(counter).digest();
  const offset = (digest.at(-1) ?? 0) & 15;
  const number = digest.readUInt32BE(offset) & 0x7f_ff_ff_ff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, '0');
}

/**
 * The step whose code this is, to be remembered as used; `null` when the code is wrong, or its step
 * is not after `lastStep`.
 */
export function matchTotp(
  secret: string,
  code: string,
  { lastStep, now }: { readonly lastStep: number | null; readonly now: Date },
): number | null {
  const given = Buffer.from(code.replaceAll(/\s/g, ''));
  const current = totpStep(now);
  let matched: number | null = null;
  for (let step = current - DRIFT; step <= current + DRIFT; step += 1) {
    const expected = Buffer.from(totpCode(secret, step));
    if (
      given.length === expected.length &&
      timingSafeEqual(given, expected) &&
      (lastStep === null || step > lastStep)
    ) {
      matched ??= step;
    }
  }
  return matched;
}

/** What the QR code says to the app. */
export function totpUri(secret: string, account: string, issuer: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return (
    `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}` +
    `&algorithm=SHA1&digits=${String(DIGITS)}&period=${String(STEP_MS / 1_000)}`
  );
}
