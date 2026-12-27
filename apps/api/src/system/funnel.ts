// The first steps of the sign-up funnel (P7.9.2), which happen before there is an account to ask the
// database about: a number for each day and step in Valkey, and nothing about who it was. The
// worker's figures (platform-metrics.ts) take them over every hour.
import type { FunnelStep } from '@sb/contracts';
import type { Redis } from 'ioredis';

/** The worker reads today and yesterday; the rest is for a worker that was away. */
const KEPT_SECONDS = 3 * 24 * 60 * 60;

const keyOf = (day: string, step: FunnelStep): string => `funnel:${day}:${step}`;

export class FunnelCounter {
  readonly #valkey: Pick<Redis, 'multi' | 'get'>;

  constructor(valkey: Pick<Redis, 'multi' | 'get'>) {
    this.#valkey = valkey;
  }

  async count(step: FunnelStep, now: Date): Promise<void> {
    const key = keyOf(now.toISOString().slice(0, 10), step);
    await this.#valkey.multi().incr(key).expire(key, KEPT_SECONDS).exec();
  }

  /** `null` when nothing was counted, or it is forgotten. */
  async of(day: string, step: FunnelStep): Promise<number | null> {
    const value = await this.#valkey.get(keyOf(day, step));
    return value === null ? null : Number(value);
  }
}
