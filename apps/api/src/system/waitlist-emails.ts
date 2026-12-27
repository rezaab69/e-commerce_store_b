// The email that says "you can sign up now" (P7.10.2), one job each, so that a mail server that is
// away delays an invitation and loses none.
import { Inject, Injectable } from '@nestjs/common';
import { waitlist } from '@sb/db';
import type { SystemDatabase } from '@sb/db/system';
import { MESSAGES, supportedLocale } from '@sb/i18n';
import { eq } from 'drizzle-orm';
import { IntlMessageFormat } from 'intl-messageformat';
import { z } from 'zod';

import type { ApiEnv } from '../env.ts';
import { EmailRefusedError, type EmailProvider } from '../runtime/email/email.ts';
import { renderEmailLayout } from '../runtime/email/layout.ts';
import { defineJob } from '../runtime/queue/job.ts';
import type { JobProcessor } from '../runtime/queue/worker-host.ts';
import { API_ENV, EMAIL_PROVIDER } from '../runtime/tokens.ts';
import { SYSTEM_DATABASE } from './system.tokens.ts';

export const waitlistInvitationJob = defineJob({
  queue: 'email',
  name: 'email.waitlist_invitation',
  payload: z.object({ entryId: z.uuid() }),
});

@Injectable()
export class WaitlistInvitationProcessor implements JobProcessor<typeof waitlistInvitationJob> {
  readonly job = waitlistInvitationJob;
  readonly #db: SystemDatabase;
  readonly #provider: EmailProvider;
  readonly #admin: string;

  constructor(
    @Inject(SYSTEM_DATABASE) db: SystemDatabase,
    @Inject(API_ENV) env: Pick<ApiEnv, 'ADMIN_URL'>,
    @Inject(EMAIL_PROVIDER) provider: EmailProvider,
  ) {
    this.#db = db;
    this.#provider = provider;
    this.#admin = env.ADMIN_URL.replace(/\/+$/, '');
  }

  async process({
    entryId,
  }: z.output<(typeof waitlistInvitationJob)['payload']>): Promise<'sent' | 'gone' | 'refused'> {
    const [entry] = await this.#db.select().from(waitlist).where(eq(waitlist.id, entryId));
    if (entry === undefined || entry.invitedAt === null) return 'gone';
    const locale = supportedLocale(entry.locale);
    const { email, admin } = MESSAGES[locale];
    const texts = email.waitlistInvitation;
    const format = (message: string): string =>
      String(
        new IntlMessageFormat(message, locale).format({
          productName: admin.shell.productName,
          email: entry.email,
        }),
      );
    const subject = format(texts.subject);
    const { html, text } = renderEmailLayout({
      locale,
      title: subject,
      paragraphs: format(texts.body).split('\n\n'),
      action: { label: format(texts.action), url: `${this.#admin}/sign-up` },
      linkHint: format(email.layout.linkHint),
      footer: format(texts.footer),
    });
    try {
      await this.#provider.send({ to: entry.email, subject, text, html });
    } catch (error) {
      if (error instanceof EmailRefusedError) return 'refused';
      throw error;
    }
    return 'sent';
  }
}
