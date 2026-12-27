import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StoreShares } from './store-shares.ts';

/** Work that goes on until it is told to end. */
function heldWork() {
  const started: string[] = [];
  const ends = new Map<string, () => void>();
  const work = (name: string) => () => {
    started.push(name);
    return new Promise<string>((resolve) => {
      ends.set(name, () => {
        resolve(name);
      });
    });
  };
  return { started, work, end: (name: string) => ends.get(name)?.() };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('StoreShares (NFR-SCAL-04)', () => {
  it('holds one store to its share, in the order they came, and leaves others alone', async () => {
    const shares = new StoreShares(2, 1_000);
    const { end, started, work } = heldWork();
    const all = ['a1', 'a2', 'a3', 'a4', 'b1'].map((name) =>
      shares.run(name.charAt(0), work(name)),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['a1', 'a2', 'b1']);

    end('a2');
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toEqual(['a1', 'a2', 'b1', 'a3']);

    for (const name of ['a1', 'a3', 'b1']) end(name);
    await vi.advanceTimersByTimeAsync(0);
    end('a4');
    expect(await Promise.all(all)).toEqual(['a1', 'a2', 'a3', 'a4', 'b1']);
  });

  it('refuses what waited too long, which then takes nobody’s turn', async () => {
    const shares = new StoreShares(1, 1_000);
    const { end, started, work } = heldWork();
    const first = shares.run('a', work('first'));
    const late = expect(shares.run('a', work('late'))).rejects.toMatchObject({
      error: { code: 'rate_limited' },
    });
    await vi.advanceTimersByTimeAsync(1_000);
    await late;
    const next = shares.run('a', work('next'));
    end('first');
    await first;
    await vi.advanceTimersByTimeAsync(0);
    end('next');
    expect(await next).toBe('next');
    expect(started).toEqual(['first', 'next']);
  });

  it('gives the connection back when the work fails', async () => {
    const shares = new StoreShares(1, 1_000);
    const fail = () => shares.run('a', () => Promise.reject(new Error('no')));
    await expect(fail()).rejects.toThrow('no');
    await expect(fail()).rejects.toThrow('no');
    expect(await shares.run('a', () => Promise.resolve('yes'))).toBe('yes');
  });
});
