import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { manualClock } from './clock.ts';
import { InvariantError } from './errors.ts';
import { createUuidV7Generator, type RandomSource, webCryptoRandom } from './id-generator.ts';

const START = '2026-11-16T00:00:00.000Z';
const START_MS = 1_794_787_200_000;
const MAX_TIMESTAMP = 2 ** 48 - 1;

/** A deterministic random source that fills every buffer with the same byte. */
const constantRandom =
  (byte: number): RandomSource =>
  (buffer) => {
    buffer.fill(byte);
  };

/** Independent reference for the RFC 9562 bit layout, using BigInt arithmetic. */
function referenceUuid(timestamp: number, counter: number, tail: number): string {
  const high = BigInt(counter) >> 30n;
  const low = BigInt(counter) & ((1n << 30n) - 1n);
  const value =
    (BigInt(timestamp) << 80n) |
    (0x7n << 76n) |
    (high << 64n) |
    (0b10n << 62n) |
    (low << 32n) |
    BigInt(tail);
  const hex = value.toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const timestampOf = (id: string): number =>
  Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16);

describe('createUuidV7Generator', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is deterministic with an injected clock and random source', () => {
    const ids = createUuidV7Generator({ clock: manualClock(START), random: constantRandom(0) });
    expect(ids.next()).toBe('01a1e1a7-4c00-7000-8000-000000000000');
    expect(ids.next()).toBe('01a1e1a7-4c00-7000-8000-000100000000');
    expect(ids.next()).toBe(referenceUuid(START_MS, 2, 0));
  });

  it('lays out time, version, counter, variant and random bits as RFC 9562 specifies', () => {
    const ids = createUuidV7Generator({ clock: manualClock(START), random: constantRandom(0xab) });
    // Six bytes of 0xab seed the counter with their low 42 bits; four more fill the tail.
    const counter = 0xab_ab_ab_ab_ab_ab % 2 ** 42;
    expect(ids.next()).toBe(referenceUuid(START_MS, counter, 0xab_ab_ab_ab));
  });

  it('produces version 7, variant 0b10 identifiers that carry the clock time', () => {
    const ids = createUuidV7Generator({ clock: manualClock(START) });
    const id = ids.next();
    expect(id.charAt(14)).toBe('7');
    expect('89ab').toContain(id.charAt(19));
    expect(timestampOf(id)).toBe(START_MS);
  });

  it('uses the system clock and the Web Crypto API by default', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(START));
    expect(timestampOf(createUuidV7Generator().next())).toBe(START_MS);
  });

  it('keeps identifiers unique and increasing within one millisecond', () => {
    const ids = createUuidV7Generator({ clock: manualClock(START) });
    const generated = Array.from({ length: 10_000 }, () => ids.next());
    expect(new Set(generated).size).toBe(generated.length);
    expect(generated.toSorted()).toEqual(generated);
  });

  it('borrows the next millisecond when the counter overflows', () => {
    const ids = createUuidV7Generator({ clock: manualClock(START), random: constantRandom(0xff) });
    const first = ids.next();
    const second = ids.next();
    expect(timestampOf(first)).toBe(START_MS);
    expect(timestampOf(second)).toBe(START_MS + 1);
    expect(second > first).toBe(true);
  });

  it('stays monotonic when the clock moves back a little', () => {
    const clock = manualClock(START);
    const ids = createUuidV7Generator({ clock });
    const before = ids.next();
    clock.advance(-5000);
    const after = ids.next();
    expect(timestampOf(after)).toBe(START_MS);
    expect(after > before).toBe(true);
  });

  it('follows the clock when it moves back by more than ten seconds', () => {
    const clock = manualClock(START);
    const ids = createUuidV7Generator({ clock });
    ids.next();
    clock.advance(-20_000);
    expect(timestampOf(ids.next())).toBe(START_MS - 20_000);
  });

  it('increases strictly for any sequence of clock steps that never go back', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 100 }),
        (steps) => {
          const clock = manualClock(START);
          const ids = createUuidV7Generator({ clock });
          let previous = '';
          for (const step of steps) {
            clock.advance(step);
            const id = ids.next();
            expect(id > previous).toBe(true);
            previous = id;
          }
        },
      ),
    );
  });

  it('refuses clock times a UUIDv7 cannot hold', () => {
    const beforeEpoch = createUuidV7Generator({ clock: manualClock('1969-12-31T23:59:59.999Z') });
    expect(() => beforeEpoch.next()).toThrow(InvariantError);
    const tooLate = createUuidV7Generator({ clock: manualClock(new Date(2 ** 48)) });
    expect(() => tooLate.next()).toThrow(InvariantError);
  });

  it('refuses to borrow a millisecond beyond the UUIDv7 range', () => {
    const ids = createUuidV7Generator({
      clock: manualClock(new Date(MAX_TIMESTAMP)),
      random: constantRandom(0xff),
    });
    ids.next();
    expect(() => ids.next()).toThrow(InvariantError);
  });
});

describe('webCryptoRandom', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fills the buffer with random bytes', () => {
    const buffer = new Uint8Array(32);
    webCryptoRandom(buffer);
    expect(buffer.some((byte) => byte !== 0)).toBe(true);
  });

  it('fails clearly when the runtime has no Web Crypto API', () => {
    vi.stubGlobal('crypto', undefined);
    expect(() => {
      webCryptoRandom(new Uint8Array(4));
    }).toThrow('The Web Crypto API is not available in this runtime');
  });
});
