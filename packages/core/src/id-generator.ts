import { type Clock, systemClock } from './clock.ts';
import { invariant } from './errors.ts';
import { type Uuid, uuidFromBytes } from './uuid.ts';

/** Creates identifiers. Code receives a generator instead of creating identifiers itself. */
export interface IdGenerator {
  /** A new UUIDv7, greater than every identifier this generator returned before. */
  next(): Uuid;
}

/** Fills `buffer` with cryptographically secure random bytes. */
export type RandomSource = (buffer: Uint8Array<ArrayBuffer>) => void;

export interface UuidV7GeneratorOptions {
  /** Defaults to the system clock. */
  readonly clock?: Clock;
  /** Defaults to the Web Crypto API. */
  readonly random?: RandomSource;
}

const MAX_TIMESTAMP = 2 ** 48 - 1;
const COUNTER_LIMIT = 2 ** 42;
const ROLLBACK_ALLOWANCE_MS = 10_000;

interface WebCrypto {
  getRandomValues(array: Uint8Array<ArrayBuffer>): unknown;
}

/** Random bytes from the Web Crypto API, which Node.js and browsers both provide. */
export function webCryptoRandom(buffer: Uint8Array<ArrayBuffer>): void {
  // Typed here because this package compiles without the DOM and Node.js type libraries.
  const { crypto } = globalThis as { readonly crypto?: WebCrypto };
  if (crypto === undefined) {
    throw new Error('The Web Crypto API is not available in this runtime');
  }
  crypto.getRandomValues(buffer);
}

/**
 * A generator of UUIDv7 identifiers (RFC 9562 §5.7) that increase strictly per generator. Each
 * holds 48 bits of Unix time in milliseconds, a 42-bit counter that is seeded randomly in each new
 * millisecond and incremented within it (RFC 9562 §6.2, method 1), and 32 random bits. When the
 * counter overflows, the generator borrows the next millisecond. When the clock moves back by
 * more than ten seconds, the generator follows it rather than drift from real time.
 */
export function createUuidV7Generator(options: UuidV7GeneratorOptions = {}): IdGenerator {
  const clock = options.clock ?? systemClock;
  const random = options.random ?? webCryptoRandom;
  const entropy = new Uint8Array(10);
  let timestamp = -1;
  let counter = 0;

  return {
    next(): Uuid {
      random(entropy);
      const now = clock.now().getTime();
      invariant(
        Number.isInteger(now) && now >= 0 && now <= MAX_TIMESTAMP,
        `The clock time ${now} is outside the UUIDv7 range`,
      );
      if (now > timestamp || now < timestamp - ROLLBACK_ALLOWANCE_MS) {
        timestamp = now;
        counter = seedCounter(entropy);
      } else if (counter + 1 < COUNTER_LIMIT) {
        counter += 1;
      } else {
        invariant(timestamp < MAX_TIMESTAMP, 'No millisecond left to borrow in the UUIDv7 range');
        timestamp += 1;
        counter = seedCounter(entropy);
      }
      return uuidFromBytes(layout(timestamp, counter, entropy));
    },
  };
}

/** The low 42 bits of the first six random bytes. */
function seedCounter(entropy: Uint8Array): number {
  let value = 0;
  for (const byte of entropy.subarray(0, 6)) {
    value = value * 256 + byte;
  }
  return value % COUNTER_LIMIT;
}

function layout(timestamp: number, counter: number, entropy: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(16);
  const timeHigh = Math.floor(timestamp / 2 ** 16); // upper 32 of the 48 timestamp bits
  const timeLow = timestamp % 2 ** 16;
  const counterHigh = Math.floor(counter / 2 ** 30); // 12 bits: rand_a
  const counterLow = counter % 2 ** 30; // 30 bits: the start of rand_b
  bytes[0] = timeHigh >>> 24;
  bytes[1] = (timeHigh >>> 16) & 0xff;
  bytes[2] = (timeHigh >>> 8) & 0xff;
  bytes[3] = timeHigh & 0xff;
  bytes[4] = timeLow >>> 8;
  bytes[5] = timeLow & 0xff;
  bytes[6] = 0x70 | (counterHigh >>> 8); // version 7
  bytes[7] = counterHigh & 0xff;
  bytes[8] = 0x80 | (counterLow >>> 24); // variant 0b10
  bytes[9] = (counterLow >>> 16) & 0xff;
  bytes[10] = (counterLow >>> 8) & 0xff;
  bytes[11] = counterLow & 0xff;
  bytes.set(entropy.subarray(6, 10), 12);
  return bytes;
}
