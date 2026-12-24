// Who has a theme open in the editor (P5.4.6): for each theme of a store, a sorted set in Valkey of
// the staff whose editor said so, by when, forgotten a moment after the last time. It is only a
// hint: while Valkey is unreachable nobody is named, and versions still keep changes from being
// overwritten.
import { THEME_PRESENCE } from '@sb/contracts';
import type { Clock, Uuid } from '@sb/core';

import type { ThemePresence } from '../application/ports.ts';

/** The ioredis command used; an unreachable server rejects it at once. */
interface ValkeyScripts {
  eval(script: string, keys: number, ...args: (string | number)[]): Promise<unknown>;
}

const ANNOUNCE = `
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', '(' .. ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return redis.call('ZRANGE', KEYS[1], 0, -1)
`;

export class ValkeyThemePresence implements ThemePresence {
  readonly #client: ValkeyScripts;
  readonly #clock: Clock;
  readonly #onFailure: (error: unknown) => void;

  constructor(client: ValkeyScripts, clock: Clock, onFailure: (error: unknown) => void) {
    this.#client = client;
    this.#clock = clock;
    this.#onFailure = onFailure;
  }

  async announce(storeId: Uuid, themeId: Uuid, userId: Uuid): Promise<readonly Uuid[]> {
    const now = this.#clock.now().getTime();
    const lasts = THEME_PRESENCE.lastsSeconds * 1_000;
    try {
      const members = await this.#client.eval(
        ANNOUNCE,
        1,
        `theme-presence:${storeId}:${themeId}`,
        now,
        now - lasts,
        userId,
        lasts,
      );
      // Verified boundary: the members are the identifiers this class added.
      return (members as Uuid[]).filter((member) => member !== userId).sort();
    } catch (error) {
      this.#onFailure(error);
      return [];
    }
  }
}
