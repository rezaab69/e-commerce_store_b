import { manualClock, type Uuid } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import { ValkeyThemePresence } from './valkey-theme-presence.ts';

const [STORE, THEME, ME, OTHER] = ['a', 'b', 'c', 'd'].map(
  (digit) => `0193b6d4-0000-7000-8000-00000000000${digit}` as Uuid,
) as [Uuid, Uuid, Uuid, Uuid];

describe('presence in Valkey (P5.4.6)', () => {
  it('announces the caller for a moment, and answers the others', async () => {
    const evaluate = vi.fn<
      (script: string, keys: number, ...args: (string | number)[]) => Promise<Uuid[]>
    >(() => Promise.resolve([OTHER, ME]));
    const clock = manualClock(new Date(100_000));
    const presence = new ValkeyThemePresence({ eval: evaluate }, clock, vi.fn());

    expect(await presence.announce(STORE, THEME, ME)).toEqual([OTHER]);
    expect(evaluate.mock.calls[0]?.slice(1)).toEqual([
      1,
      `theme-presence:${STORE}:${THEME}`,
      100_000,
      55_000,
      ME,
      45_000,
    ]);
  });

  it('names nobody while Valkey is unreachable, and reports it', async () => {
    const report = vi.fn();
    const failure = new Error('down');
    const presence = new ValkeyThemePresence(
      { eval: () => Promise.reject(failure) },
      manualClock(new Date(0)),
      report,
    );
    expect(await presence.announce(STORE, THEME, ME)).toEqual([]);
    expect(report).toHaveBeenCalledWith(failure);
  });
});
