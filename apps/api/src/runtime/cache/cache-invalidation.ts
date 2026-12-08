// Invalidation of the in-process caches of every process (system architecture §9): a writer
// publishes which key of which cache changed, after its change committed, and each process drops
// that entry. The message travels over a Valkey channel; the publishing process drops its own
// entry first, so it never depends on Valkey for itself. While Valkey is down other processes
// keep their entries until the time to live runs out.
import type { Clock } from '@sb/core';
import { z } from 'zod';

import { oncePerMinute } from '../logging/throttled-report.ts';

/** The Valkey channel every process listens on. */
export const INVALIDATION_CHANNEL = 'sb:cache-invalidation';

/** The key that invalidates every entry of a cache. */
export const EVERY_KEY = '*';

/** Where messages travel between processes. */
export interface InvalidationChannel {
  publish(message: string): Promise<void>;
  /**
   * Delivers every message to `listener`, and calls `resumed` when the channel is back after an
   * outage, in which messages may have been lost.
   */
  listen(listener: (message: string) => void, resumed: () => void): void;
}

const Message = z.object({ topic: z.string().min(1), key: z.string().min(1) });

/** The message a writer outside the API's processes (a command) publishes, as the bus does. */
export function invalidationMessage(topic: string, key: string): string {
  return JSON.stringify({ topic, key });
}

export class CacheInvalidationBus {
  readonly #channel: InvalidationChannel;
  readonly #handlers = new Map<string, ((key: string) => void)[]>();
  readonly #report: (error: unknown) => void;

  constructor(channel: InvalidationChannel, clock: Clock, report: (error: unknown) => void) {
    this.#channel = channel;
    this.#report = oncePerMinute(clock, report);
    channel.listen(
      (raw) => {
        const message = parse(raw);
        if (message !== undefined) this.#deliver(message.topic, message.key);
      },
      () => {
        for (const topic of this.#handlers.keys()) this.#deliver(topic, EVERY_KEY);
      },
    );
  }

  /** Calls `handler` with each key of `topic` that changed, `EVERY_KEY` for all of them. */
  subscribe(topic: string, handler: (key: string) => void): void {
    this.#handlers.set(topic, [...(this.#handlers.get(topic) ?? []), handler]);
  }

  /** Announces that `key` of `topic` changed. Call it after the change committed. */
  async publish(topic: string, key: string): Promise<void> {
    this.#deliver(topic, key);
    try {
      await this.#channel.publish(invalidationMessage(topic, key));
    } catch (error) {
      this.#report(error);
    }
  }

  #deliver(topic: string, key: string): void {
    for (const handler of this.#handlers.get(topic) ?? []) handler(key);
  }
}

function parse(raw: string): z.output<typeof Message> | undefined {
  try {
    const parsed = Message.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
