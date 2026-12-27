// The people who wait for an invitation (P7.10.2), in `platform.waitlist`, and the rule that makes
// it matter: while the flag `sign_up_by_invitation` is on, only who was invited makes an account.
import type { Uuid } from '@sb/core';
import { type RuntimeDatabase, waitlist } from '@sb/db';
import { asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { ControlTransaction } from '../runtime/database/control-transaction.ts';

export interface WaitlistEntry {
  readonly email: string;
  readonly locale: string;
  readonly askedAt: Date;
  readonly invitedAt: Date | null;
}

const LISTED = 100;

export class Waitlist {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  /** Nothing changes for an address that is on the list. */
  async join(entry: {
    readonly id: Uuid;
    readonly email: string;
    readonly locale: string;
    readonly now: Date;
  }): Promise<void> {
    const { id, email, locale, now } = entry;
    await this.#db
      .insert(waitlist)
      .values({ id, email, locale, askedAt: now })
      .onConflictDoNothing({ target: waitlist.email });
  }

  async isInvited(email: string): Promise<boolean> {
    const [entry] = await this.#db
      .select({ invitedAt: waitlist.invitedAt })
      .from(waitlist)
      .where(eq(waitlist.email, email));
    return entry !== undefined && entry.invitedAt !== null;
  }

  async counts(): Promise<{ readonly waiting: number; readonly invited: number }> {
    const [row] = await this.#db
      .select({
        waiting: sql<number>`count(*) FILTER (WHERE ${isNull(waitlist.invitedAt)})::int`,
        invited: count(waitlist.invitedAt),
      })
      .from(waitlist);
    return row ?? { waiting: 0, invited: 0 };
  }

  /** The longest waiting first. */
  async waiting(): Promise<readonly WaitlistEntry[]> {
    return this.#db
      .select({
        email: waitlist.email,
        locale: waitlist.locale,
        askedAt: waitlist.askedAt,
        invitedAt: waitlist.invitedAt,
      })
      .from(waitlist)
      .where(isNull(waitlist.invitedAt))
      .orderBy(asc(waitlist.askedAt), asc(waitlist.id))
      .limit(LISTED);
  }

  /** The next so many, and which: two of the staff who invite at once never invite the same. */
  async inviteNext(tx: ControlTransaction, next: number, now: Date): Promise<readonly string[]> {
    const chosen = tx
      .select({ id: waitlist.id })
      .from(waitlist)
      .where(isNull(waitlist.invitedAt))
      .orderBy(asc(waitlist.askedAt), asc(waitlist.id))
      .limit(next)
      .for('update', { skipLocked: true });
    const invited = await tx
      .update(waitlist)
      .set({ invitedAt: now })
      .where(inArray(waitlist.id, chosen))
      .returning({ id: waitlist.id });
    return invited.map(({ id }) => id);
  }

  /** One address, whether it asked or not. */
  async invite(
    tx: ControlTransaction,
    entry: {
      readonly id: Uuid;
      readonly email: string;
      readonly locale: string;
      readonly now: Date;
    },
  ): Promise<string> {
    const { id, email, locale, now } = entry;
    const [invited] = await tx
      .insert(waitlist)
      .values({ id, email, locale, askedAt: now, invitedAt: now })
      .onConflictDoUpdate({ target: waitlist.email, set: { invitedAt: now } })
      .returning({ id: waitlist.id });
    return invited?.id ?? id;
  }
}
