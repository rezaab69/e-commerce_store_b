// The visits under way, in Valkey (P6.4.1; security §10). A visitor is known by an HMAC of the store,
// their address and their browser under a salt made anew every day and kept for two: once it is
// gone, nobody can tell who a pseudonym was, or that two days saw the same person. Nothing is
// stored on the shopper's device, and neither address nor browser is stored anywhere.
import { createHmac, randomBytes } from 'node:crypto';

import type { Uuid } from '@sb/core';
import type { Redis } from 'ioredis';
import { z } from 'zod';

import type { Session, VisitSessions } from '../application/ports.ts';

const DAY_SECONDS = 24 * 60 * 60;
/** Without a page for so long, a visit is over. */
const VISIT_SECONDS = 30 * 60;
const PSEUDONYM_LENGTH = 32;

const sessionSchema = z.object({
  id: z.uuid(),
  source: z.string(),
  medium: z.string().nullable(),
  campaign: z.string().nullable(),
});

function sessionOf(stored: string | null): Session | null {
  if (stored === null) return null;
  const parsed = sessionSchema.safeParse(JSON.parse(stored));
  // Verified boundary: the schema checked that the identifier is a UUID.
  return parsed.success ? { ...parsed.data, id: parsed.data.id as Uuid } : null;
}

const keyOf = (storeId: Uuid, visitorId: string) => `analytics:visit:${storeId}:${visitorId}`;

export class ValkeyVisitSessions implements VisitSessions {
  readonly #valkey: Redis;
  /** The salt this process read last, by its day. */
  #salt: { readonly day: string; readonly salt: string } | null = null;

  constructor(valkey: Redis) {
    this.#valkey = valkey;
  }

  async visitor(storeId: Uuid, ip: string, userAgent: string, now: Date): Promise<string> {
    const salt = await this.#saltOf(now.toISOString().slice(0, 10));
    return createHmac('sha256', salt)
      .update(`${storeId}|${ip}|${userAgent}`)
      .digest('hex')
      .slice(0, PSEUDONYM_LENGTH);
  }

  async current(storeId: Uuid, visitorId: string): Promise<Session | null> {
    return sessionOf(await this.#valkey.getex(keyOf(storeId, visitorId), 'EX', VISIT_SECONDS));
  }

  async begin(storeId: Uuid, visitorId: string, session: Session): Promise<Session> {
    const key = keyOf(storeId, visitorId);
    const { id, source, medium, campaign } = session;
    const value = JSON.stringify({ id, source, medium, campaign });
    // Answers what was there before: another request's visit, which then is this one's too.
    const before = await this.#valkey.set(key, value, 'EX', VISIT_SECONDS, 'NX', 'GET');
    return sessionOf(before) ?? session;
  }

  async end(storeId: Uuid, visitorId: string): Promise<void> {
    await this.#valkey.del(keyOf(storeId, visitorId));
  }

  async #saltOf(day: string): Promise<string> {
    if (this.#salt?.day === day) return this.#salt.salt;
    const fresh = randomBytes(32).toString('hex');
    const key = `analytics:salt:${day}`;
    const before = await this.#valkey.set(key, fresh, 'EX', 2 * DAY_SECONDS, 'NX', 'GET');
    const salt = before ?? fresh;
    this.#salt = { day, salt };
    return salt;
  }
}
