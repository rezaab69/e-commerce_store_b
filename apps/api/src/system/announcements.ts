// Announcements (P7.9.5; PLT-008), in `platform.announcements`: read by everybody who runs a store,
// written by the platform's staff through the console.
import type { AnnouncementTexts } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { announcements, type RuntimeDatabase, users } from '@sb/db';
import { and, desc, eq, gt, isNull, lte, or } from 'drizzle-orm';

import type { ControlTransaction } from '../runtime/database/control-transaction.ts';

export interface AnnouncementRecord {
  readonly id: string;
  readonly tone: 'info' | 'warning';
  readonly texts: AnnouncementTexts;
  readonly url: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date | null;
  readonly createdBy: string | null;
  readonly createdAt: Date;
}

export interface NewAnnouncement extends Omit<AnnouncementRecord, 'id' | 'createdBy'> {
  readonly id: Uuid;
  readonly createdBy: Uuid;
}

const LISTED = 50;
/** More at once than anybody reads. */
const SHOWN = 5;

export class Announcements {
  readonly #db: RuntimeDatabase;

  constructor(db: RuntimeDatabase) {
    this.#db = db;
  }

  /** What holds at `now`: warnings first, then the newest. */
  async current(now: Date): Promise<readonly AnnouncementRecord[]> {
    const rows = await this.#select()
      .where(
        and(
          lte(announcements.startsAt, now),
          or(isNull(announcements.endsAt), gt(announcements.endsAt, now)),
        ),
      )
      // `warning` comes after `info` in the alphabet.
      .orderBy(desc(announcements.tone), desc(announcements.startsAt), desc(announcements.id))
      .limit(SHOWN);
    return rows as readonly AnnouncementRecord[];
  }

  async list(): Promise<readonly AnnouncementRecord[]> {
    const rows = await this.#select()
      .orderBy(desc(announcements.createdAt), desc(announcements.id))
      .limit(LISTED);
    return rows as readonly AnnouncementRecord[];
  }

  async find(id: Uuid): Promise<AnnouncementRecord | null> {
    const [row] = await this.#select().where(eq(announcements.id, id));
    return (row as AnnouncementRecord | undefined) ?? null;
  }

  async publish(tx: ControlTransaction, announcement: NewAnnouncement): Promise<void> {
    await tx.insert(announcements).values(announcement);
  }

  /** False when it had ended already. One that has not begun never does. */
  async end(tx: ControlTransaction, id: Uuid, now: Date): Promise<boolean> {
    const ended = await tx
      .update(announcements)
      .set({ endsAt: now })
      .where(
        and(
          eq(announcements.id, id),
          or(isNull(announcements.endsAt), gt(announcements.endsAt, now)),
        ),
      )
      .returning({ id: announcements.id });
    return ended.length > 0;
  }

  #select() {
    return this.#db
      .select({
        id: announcements.id,
        tone: announcements.tone,
        texts: announcements.texts,
        url: announcements.url,
        startsAt: announcements.startsAt,
        endsAt: announcements.endsAt,
        createdBy: users.email,
        createdAt: announcements.createdAt,
      })
      .from(announcements)
      .leftJoin(users, eq(users.id, announcements.createdBy))
      .$dynamic();
  }
}

/** The text in the reader's language; in English when it was not written in it. */
export function announcementText(
  texts: AnnouncementTexts,
  locale: string | undefined,
): { readonly locale: string; readonly title: string; readonly body: string } {
  const language = locale?.split('-')[0]?.toLowerCase();
  if (language === 'fa' && texts.fa !== null) return { locale: 'fa', ...texts.fa };
  return { locale: 'en', ...texts.en };
}
