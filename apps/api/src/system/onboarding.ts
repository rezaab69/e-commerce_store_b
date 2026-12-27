// The emails that help a new store along (P7.9.2), looked for every hour across the stores: a
// welcome, a hand with the first product, what is left before the launch, and the first order. Each
// goes once per store, to its owner, only while it is still true and only within its days, so that
// a store is never told days late, or told what it has done. Whoever does not want them says so
// with the link at their end.
//
// Two jobs: the round decides who is written to, and records it; an email is a job of its own, which
// can be tried again. Both run as `sb_system`, which alone reads across stores.
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { type Clock, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { ONBOARDING_STEPS, onboardingEmails, type OnboardingStep } from '@sb/db';
import type { SystemDatabase } from '@sb/db/system';
import { MESSAGES, supportedLocale } from '@sb/i18n';
import { Queue } from 'bullmq';
import { and, eq, sql } from 'drizzle-orm';
import { IntlMessageFormat } from 'intl-messageformat';
import type { Logger } from 'pino';
import { z } from 'zod';

import type { ApiEnv } from '../env.ts';
import { EmailRefusedError, type EmailProvider } from '../runtime/email/email.ts';
import { renderEmailLayout } from '../runtime/email/layout.ts';
import { defineJob, enqueueJob, producerQueueOptions } from '../runtime/queue/job.ts';
import type { JobProcessor } from '../runtime/queue/worker-host.ts';
import { createTipsToken } from '../runtime/security/tips-token.ts';
import { API_ENV, CLOCK, EMAIL_PROVIDER, LOGGER } from '../runtime/tokens.ts';
import { SYSTEM_DATABASE } from './system.tokens.ts';

export const onboardingRoundJob = defineJob({
  queue: 'scheduled',
  name: 'scheduled.onboarding_emails',
  payload: z.object({}),
  schedule: '40 * * * *',
});

export const onboardingEmailJob = defineJob({
  queue: 'email',
  name: 'email.onboarding',
  payload: z.object({ storeId: z.uuid(), step: z.enum(ONBOARDING_STEPS) }),
});

const DAY_MS = 86_400_000;

/** Days since the store was made, or launched: from the first until the second. */
const DAYS: Readonly<Record<OnboardingStep, readonly [number, number]>> = Object.freeze({
  welcome: [0, 2],
  first_product: [2, 5],
  launch: [5, 9],
  first_order: [3, 7],
});

/** What has to be true of the store `s` for the email to be of any use. */
const STILL_TRUE = Object.freeze({
  welcome: sql`s.launched_at IS NULL`,
  first_product: sql`s.launched_at IS NULL AND NOT EXISTS (
    SELECT 1 FROM tenant.products p
     WHERE p.store_id = s.id AND NOT EXISTS (
       SELECT 1 FROM tenant.sample_records r WHERE r.store_id = p.store_id AND r.product_id = p.id))`,
  launch: sql`s.launched_at IS NULL`,
  first_order: sql`s.launched_at IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM tenant.orders o WHERE o.store_id = s.id AND NOT o.is_test)`,
} satisfies Record<OnboardingStep, ReturnType<typeof sql>>);

/** The oldest owner of the store's organization, when they can be written to and want it. */
const OWNER = sql`
  JOIN LATERAL (
    SELECT u.id, u.email, u.name, u.locale, u.email_verified_at, u.tips_stopped_at, u.status
      FROM platform.organization_members m
      JOIN platform.users u ON u.id = m.user_id
     WHERE m.organization_id = s.organization_id AND m.role = 'owner'
     ORDER BY m.created_at, m.id
     LIMIT 1) u ON u.status = 'active' AND u.email_verified_at IS NOT NULL AND u.tips_stopped_at IS NULL`;

const OPEN = sql`s.provisioned_at IS NOT NULL AND s.status IN ('trial', 'active', 'past_due')`;

@Injectable()
export class OnboardingRoundProcessor
  implements JobProcessor<typeof onboardingRoundJob>, OnApplicationShutdown
{
  readonly job = onboardingRoundJob;
  readonly #db: SystemDatabase;
  readonly #clock: Clock;
  readonly #logger: Logger;
  readonly #emails: Queue;

  constructor(
    @Inject(SYSTEM_DATABASE) db: SystemDatabase,
    @Inject(API_ENV) env: ApiEnv,
    @Inject(CLOCK) clock: Clock,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.#db = db;
    this.#clock = clock;
    this.#logger = logger;
    this.#emails = new Queue('email', producerQueueOptions(env, 'sb-worker-onboarding'));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.#emails.close();
  }

  async process(): Promise<{ readonly queued: number }> {
    const now = this.#clock.now();
    let queued = 0;
    for (const step of ONBOARDING_STEPS) {
      for (const storeId of await this.#due(step, now)) {
        // Queued first: a job of the same name is not queued twice, and a round that fails between
        // the two finds the store again.
        await enqueueJob(
          this.#emails,
          onboardingEmailJob,
          { storeId, step },
          {
            jobId: `onboarding-${step}-${storeId}`,
          },
        );
        await this.#db
          .insert(onboardingEmails)
          .values({ storeId, step, queuedAt: now })
          .onConflictDoNothing();
        queued += 1;
      }
    }
    this.#logger.info({ event: 'onboarding.round', queued }, 'New stores were looked at');
    return { queued };
  }

  async #due(step: OnboardingStep, now: Date): Promise<readonly string[]> {
    const [from, until] = DAYS[step];
    const since = step === 'first_order' ? sql`s.launched_at` : sql`s.created_at`;
    const at = (days: number): string => new Date(now.getTime() - days * DAY_MS).toISOString();
    const { rows } = await this.#db.execute<{ id: string }>(sql`
      SELECT s.id FROM platform.stores s ${OWNER}
       WHERE ${OPEN} AND ${STILL_TRUE[step]}
         AND ${since} > ${at(until)}::timestamptz AND ${since} <= ${at(from)}::timestamptz
         AND NOT EXISTS (
           SELECT 1 FROM platform.onboarding_emails e WHERE e.store_id = s.id AND e.step = ${step})
       LIMIT 500`);
    return rows.map(({ id }) => id);
  }
}

const TEXTS = {
  welcome: 'welcome',
  first_product: 'firstProduct',
  launch: 'launch',
  first_order: 'firstOrder',
} as const satisfies Record<OnboardingStep, string>;

/** Where in the admin each leads. */
const PAGES = {
  welcome: '',
  first_product: '/products/new',
  launch: '',
  first_order: '/discounts',
} as const satisfies Record<OnboardingStep, string>;

type Recipient = Record<string, unknown> & {
  readonly store_name: string;
  readonly user_id: string;
  readonly email: string;
  readonly name: string;
  readonly locale: string;
};

@Injectable()
export class OnboardingEmailProcessor implements JobProcessor<typeof onboardingEmailJob> {
  readonly job = onboardingEmailJob;
  readonly #db: SystemDatabase;
  readonly #provider: EmailProvider;
  readonly #clock: Clock;
  readonly #admin: string;
  readonly #keys: string;

  constructor(
    @Inject(SYSTEM_DATABASE) db: SystemDatabase,
    @Inject(API_ENV) env: Pick<ApiEnv, 'ADMIN_URL' | 'PREVIEW_TOKEN_KEYS'>,
    @Inject(EMAIL_PROVIDER) provider: EmailProvider,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#db = db;
    this.#provider = provider;
    this.#clock = clock;
    this.#admin = env.ADMIN_URL.replace(/\/+$/, '');
    this.#keys = env.PREVIEW_TOKEN_KEYS;
  }

  async process({
    storeId,
    step,
  }: z.output<(typeof onboardingEmailJob)['payload']>): Promise<'sent' | 'outdated' | 'refused'> {
    // Asked again: the store may have launched, or its owner said no, since the round.
    const { rows } = await this.#db.execute<Recipient>(sql`
      SELECT s.name AS store_name, u.id AS user_id, u.email, u.name, u.locale
        FROM platform.stores s ${OWNER}
       WHERE s.id = ${storeId}::uuid AND ${OPEN} AND ${STILL_TRUE[step]}`);
    const [recipient] = rows;
    if (recipient === undefined) return 'outdated';
    const locale = supportedLocale(recipient.locale);
    const { email, admin } = MESSAGES[locale];
    const { footer, stop, ...steps } = email.onboarding;
    const texts = steps[TEXTS[step]];
    const format = (message: string): string =>
      String(
        new IntlMessageFormat(message, locale).format({
          storeName: recipient.store_name,
          name: recipient.name,
          productName: admin.shell.productName,
        }),
      );
    const subject = format(texts.subject);
    const home = `${this.#admin}/stores/${encodeTypeId(ID_PREFIXES.store, storeId as Uuid)}`;
    const token = createTipsToken(this.#keys, recipient.user_id as Uuid);
    const { html, text } = renderEmailLayout({
      locale,
      title: subject,
      paragraphs: format(texts.body).split('\n\n'),
      action: { label: format(texts.action), url: `${home}${PAGES[step]}` },
      linkHint: format(email.layout.linkHint),
      footer: format(footer),
      // In the fragment, which browsers send to nobody.
      unsubscribe: { label: format(stop), url: `${this.#admin}/stop-emails#${token}` },
    });
    try {
      await this.#provider.send({ to: recipient.email, subject, text, html });
    } catch (error) {
      if (error instanceof EmailRefusedError) return 'refused';
      throw error;
    }
    await this.#db
      .update(onboardingEmails)
      .set({ sentAt: this.#clock.now() })
      .where(and(eq(onboardingEmails.storeId, storeId), eq(onboardingEmails.step, step)));
    return 'sent';
  }
}
