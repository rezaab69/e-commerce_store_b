// An authenticator app, as a person's telephone has it (RFC 6238).
import { createHmac } from 'node:crypto';

// eslint-disable-next-line no-restricted-syntax -- the clock of the telephone
const now = (): number => Date.now();

const STEP_MS = 30_000;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** What an authenticator app shows for `secret`, `ahead` steps from now (RFC 6238). */
export function appCode(secret: string, ahead = 0): string {
  const bits = Array.from(secret).map((letter) =>
    BASE32.indexOf(letter).toString(2).padStart(5, '0'),
  );
  const key = Buffer.from(
    (bits.join('').match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now() / STEP_MS) + ahead));
  const digest = createHmac('sha1', key).update(counter).digest();
  const number = digest.readUInt32BE((digest.at(-1) ?? 0) & 15) & 0x7f_ff_ff_ff;
  return String(number % 1_000_000).padStart(6, '0');
}
