import { describe, expect, it } from 'vitest';

import { manualClock } from './clock.ts';
import { createUuidV7Generator } from './id-generator.ts';
import { createSeededRandom } from './seeded-random.ts';

function bytes(seed: string, length: number): number[] {
  const buffer = new Uint8Array(length);
  createSeededRandom(seed)(buffer);
  return [...buffer];
}

describe('createSeededRandom', () => {
  it('gives the same bytes for the same seed, on every run and platform', () => {
    expect(bytes('demo-store', 16)).toEqual(bytes('demo-store', 16));
    // Pinned: seed data depends on this sequence never changing.
    expect(bytes('demo-store', 8)).toEqual([111, 90, 45, 17, 167, 248, 118, 236]);
  });

  it('gives different bytes for different seeds', () => {
    expect(bytes('demo-store', 16)).not.toEqual(bytes('demo-store-2', 16));
    expect(bytes('', 16)).not.toEqual(bytes(' ', 16));
  });

  it('continues the sequence across calls and fills any length', () => {
    const random = createSeededRandom('sequence');
    const first = new Uint8Array(5);
    const second = new Uint8Array(3);
    random(first);
    random(second);

    expect([...first]).toEqual(bytes('sequence', 5));
    expect([...first, ...second]).not.toEqual(bytes('sequence', 8));
  });

  it('spreads its bytes over the whole range', () => {
    const sample = bytes('distribution', 65_536);
    const mean = sample.reduce((sum, byte) => sum + byte, 0) / sample.length;

    expect(new Set(sample).size).toBe(256);
    expect(mean).toBeGreaterThan(125);
    expect(mean).toBeLessThan(130);
  });

  it('makes a UUIDv7 generator deterministic', () => {
    const generate = (): string[] => {
      const ids = createUuidV7Generator({
        clock: manualClock('2026-01-01T00:00:00.000Z'),
        random: createSeededRandom('seed-step'),
      });
      return [ids.next(), ids.next(), ids.next()];
    };

    expect(generate()).toEqual(generate());
    expect(generate()[0]).toBe('019b76da-a800-746b-bb80-b3459717114b');
  });
});
