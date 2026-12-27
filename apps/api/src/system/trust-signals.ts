// Signals of abuse (P7.8.3; security §14), looked for every hour across the stores: a name that
// phishing pages borrow, an owner with a throwaway mailbox, many new accounts from one address,
// payments that look like cards being tried, and email that people complain about. Each becomes one
// report in the queue of the console, for a person to decide. A signal that was reported is not
// reported again: once for good, or once a week where it is about how a store behaves.
//
// It runs as `sb_system`, which alone reads across stores.
import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@sb/core';
import type { SystemDatabase } from '@sb/db/system';
import { sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';

import type { ApiEnv } from '../env.ts';
import { defineJob } from '../runtime/queue/job.ts';
import type { JobProcessor } from '../runtime/queue/worker-host.ts';
import { API_ENV, CLOCK, ID_GENERATOR, LOGGER } from '../runtime/tokens.ts';
import { borrowedName, emailIsUnwanted, isDisposable, paymentsLookTried } from './suspicion.ts';
import { SYSTEM_DATABASE } from './system.tokens.ts';

export const trustSignalsJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.trust_signals',
  payload: z.object({}),
  schedule: '25 * * * *',
});

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** More than an hour, so that a run that fails is made up for by the next. */
const NEW_FOR_MS = 3 * HOUR_MS;
/** Accounts from one address within a day; a family or an office has fewer. */
const MANY_ACCOUNTS = 5;

type Category = 'fraud' | 'phishing' | 'spam';

interface Signal {
  readonly key: string;
  readonly storeId: string;
  readonly category: Category;
  readonly details: string;
}

const percent = (part: number, whole: number): string =>
  `${String(Math.round((part / whole) * 1_000) / 10)}%`;

/** The Monday of the week, which names it. */
function weekOf(now: Date): string {
  const monday = new Date(now.getTime() - ((now.getUTCDay() + 6) % 7) * DAY_MS);
  return monday.toISOString().slice(0, 10);
}

@Injectable()
export class TrustSignalsProcessor implements JobProcessor<typeof trustSignalsJob> {
  readonly job = trustSignalsJob;
  readonly #db: SystemDatabase;
  readonly #clock: Clock;
  readonly #ids: IdGenerator;
  readonly #logger: Logger;
  readonly #storefrontUrl: string;

  constructor(
    @Inject(SYSTEM_DATABASE) db: SystemDatabase,
    @Inject(API_ENV) env: Pick<ApiEnv, 'STOREFRONT_URL'>,
    @Inject(CLOCK) clock: Clock,
    @Inject(ID_GENERATOR) ids: IdGenerator,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#db = db;
    this.#storefrontUrl = env.STOREFRONT_URL;
    this.#clock = clock;
    this.#ids = ids;
    this.#logger = logger;
  }

  async process(): Promise<{ readonly found: number; readonly filed: number }> {
    const now = this.#clock.now();
    const since = (ms: number): string => new Date(now.getTime() - ms).toISOString();
    const signals = [
      ...(await this.#names(since(NEW_FOR_MS))),
      ...(await this.#mailboxes(since(NEW_FOR_MS))),
      ...(await this.#velocity(since(DAY_MS))),
      ...(await this.#payments(since(DAY_MS), weekOf(now))),
      ...(await this.#email(since(7 * DAY_MS), weekOf(now))),
    ];
    let filed = 0;
    for (const signal of signals) if (await this.#file(signal, now)) filed += 1;
    if (filed > 0) {
      this.#logger.warn(
        { event: 'trust.signals_filed', found: signals.length, filed },
        'Stores wait for a look in the abuse queue',
      );
    }
    return { found: signals.length, filed };
  }

  /** What new stores, and domains connected lately, are called. */
  async #names(since: string): Promise<readonly Signal[]> {
    const { rows } = await this.#db.execute<{ store_id: string; what: string; name: string }>(sql`
      SELECT id AS store_id, 'handle' AS what, handle::text AS name
        FROM platform.stores WHERE created_at >= ${since}
      UNION ALL
      SELECT id, 'name', name FROM platform.stores WHERE updated_at >= ${since}
      UNION ALL
      SELECT store_id, 'domain', hostname::text FROM platform.domains
       WHERE kind = 'custom' AND created_at >= ${since}`);
    return rows.flatMap(({ name, store_id, what }) => {
      const borrowed = borrowedName(name);
      return borrowed === null
        ? []
        : [
            {
              key: `name:${store_id}:${borrowed}`,
              storeId: store_id,
              category: 'phishing' as const,
              details: `The store’s ${what} is “${name}”, which borrows the name “${borrowed}”.`,
            },
          ];
    });
  }

  async #mailboxes(since: string): Promise<readonly Signal[]> {
    const { rows } = await this.#db.execute<{ store_id: string; email: string }>(sql`
      SELECT s.id AS store_id, u.email::text AS email
        FROM platform.stores s
        JOIN platform.organization_members m
          ON m.organization_id = s.organization_id AND m.role = 'owner'
        JOIN platform.users u ON u.id = m.user_id
       WHERE s.created_at >= ${since}`);
    return rows
      .filter(({ email }) => isDisposable(email))
      .map(({ email, store_id }) => ({
        key: `mailbox:${store_id}`,
        storeId: store_id,
        category: 'fraud',
        details: `The owner signed up with a throwaway mailbox (${email.slice(email.lastIndexOf('@'))}).`,
      }));
  }

  /** The stores of accounts that are new and share their address with several other new ones. */
  async #velocity(since: string): Promise<readonly Signal[]> {
    const { rows } = await this.#db.execute<{ store_id: string; accounts: number }>(sql`
      WITH fresh AS (
        SELECT DISTINCT i.ip, i.user_id
          FROM platform.sign_ins i JOIN platform.users u ON u.id = i.user_id
         WHERE u.created_at >= ${since} AND i.outcome = 'succeeded' AND i.ip IS NOT NULL
           AND i.occurred_at >= ${since}
      ), crowded AS (
        SELECT ip, count(*)::int AS accounts FROM fresh GROUP BY ip
        HAVING count(*) >= ${MANY_ACCOUNTS}
      )
      SELECT s.id AS store_id, max(c.accounts)::int AS accounts
        FROM crowded c JOIN fresh f USING (ip)
        JOIN platform.organization_members m ON m.user_id = f.user_id AND m.role = 'owner'
        JOIN platform.stores s ON s.organization_id = m.organization_id
       WHERE s.created_at >= ${since}
       GROUP BY s.id`);
    return rows.map(({ accounts, store_id }) => ({
      key: `velocity:${store_id}`,
      storeId: store_id,
      category: 'fraud',
      details: `Its owner is one of ${String(accounts)} accounts made from one address within a day.`,
    }));
  }

  /** An attempt that the shopper gave up is no failure. */
  async #payments(since: string, week: string): Promise<readonly Signal[]> {
    const { rows } = await this.#db.execute<{ store_id: string; failed: number; total: number }>(
      sql`
      SELECT store_id, count(*) FILTER (WHERE status = 'failed')::int AS failed,
             count(*)::int AS total
        FROM tenant.payment_sessions
       WHERE mode = 'live' AND status IN ('failed', 'authorized', 'captured')
         AND created_at >= ${since}
       GROUP BY store_id`,
    );
    return rows.filter(paymentsLookTried).map(({ failed, store_id, total }) => ({
      key: `payments:${store_id}:${week}`,
      storeId: store_id,
      category: 'fraud',
      details:
        `${String(failed)} of ${String(total)} payments failed within a day ` +
        `(${percent(failed, total)}), as when stolen cards are tried out.`,
    }));
  }

  async #email(since: string, week: string): Promise<readonly Signal[]> {
    const { rows } = await this.#db.execute<{
      store_id: string;
      sent: number;
      bounced: number;
      complained: number;
    }>(sql`
      SELECT store_id, count(*)::int AS sent,
             count(*) FILTER (WHERE status = 'bounced')::int AS bounced,
             count(*) FILTER (WHERE status = 'complained')::int AS complained
        FROM tenant.email_messages
       WHERE sent_at >= ${since} AND NOT is_test
       GROUP BY store_id`);
    return rows.filter(emailIsUnwanted).map(({ bounced, complained, sent, store_id }) => ({
      key: `email:${store_id}:${week}`,
      storeId: store_id,
      category: 'spam',
      details:
        `Of ${String(sent)} emails in seven days, ${String(complained)} were called spam and ` +
        `${String(bounced)} came back.`,
    }));
  }

  /** False when it was reported before. */
  async #file({ category, details, key, storeId }: Signal, now: Date): Promise<boolean> {
    const at = now.toISOString();
    const { rowCount } = await this.#db.execute(sql`
      INSERT INTO platform.abuse_reports
        (id, store_id, category, url, details, source, signal_key, status, created_at, updated_at)
      SELECT ${this.#ids.next()}, s.id, ${category},
             replace(${this.#storefrontUrl}::text, '{domain}', coalesce(
               (SELECT hostname::text FROM platform.domains
                 WHERE store_id = s.id AND is_primary), s.handle::text)),
             ${details}, 'signal', ${key}, 'open', ${at}, ${at}
        FROM platform.stores s WHERE s.id = ${storeId}
      ON CONFLICT (signal_key) DO NOTHING`);
    return (rowCount ?? 0) > 0;
  }
}
