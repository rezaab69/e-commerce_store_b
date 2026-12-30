// The email that tells a partner what became of an app or a theme they sent (P8.5.2), one job
// each. It goes to the contact address of the partner profile, in the language of the
// organization's owner, and carries the reviewer's note.
import { Inject, Injectable } from '@nestjs/common';
import { appSubmissions, organizationMembers, partners, themeSubmissions, users } from '@sb/db';
import type { SystemDatabase } from '@sb/db/system';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { MESSAGES, supportedLocale } from '@sb/i18n';
import { and, asc, eq } from 'drizzle-orm';
import { IntlMessageFormat } from 'intl-messageformat';
import { z } from 'zod';

import type { ApiEnv } from '../env.ts';
import { EmailRefusedError, type EmailProvider } from '../runtime/email/email.ts';
import { renderEmailLayout } from '../runtime/email/layout.ts';
import { defineJob } from '../runtime/queue/job.ts';
import type { JobProcessor } from '../runtime/queue/worker-host.ts';
import { API_ENV, EMAIL_PROVIDER } from '../runtime/tokens.ts';
import { SYSTEM_DATABASE } from './system.tokens.ts';

export const reviewDecisionJob = defineJob({
  queue: 'email',
  name: 'email.review_decision',
  payload: z.object({ kind: z.enum(['app', 'theme']), submissionId: z.uuid() }),
});

type Payload = z.output<(typeof reviewDecisionJob)['payload']>;

/** What partners are told of: `withdrawn` by the platform has a note, by themselves it has none. */
const OUTCOMES = ['accepted', 'returned', 'withdrawn'] as const;

@Injectable()
export class ReviewDecisionProcessor implements JobProcessor<typeof reviewDecisionJob> {
  readonly job = reviewDecisionJob;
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

  async process({ kind, submissionId }: Payload): Promise<'sent' | 'gone' | 'refused'> {
    const table = kind === 'app' ? appSubmissions : themeSubmissions;
    const [decided] = await this.#db
      .select({
        name: table.name,
        note: table.note,
        organizationId: table.organizationId,
        status: table.status,
      })
      .from(table)
      .where(eq(table.id, submissionId));
    const outcome = OUTCOMES.find((one) => one === decided?.status);
    if (decided === undefined || decided.note === null || outcome === undefined) return 'gone';
    const [owner] = await this.#db
      .select({ contactEmail: partners.contactEmail, email: users.email, locale: users.locale })
      .from(organizationMembers)
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .leftJoin(partners, eq(partners.organizationId, organizationMembers.organizationId))
      .where(
        and(
          eq(organizationMembers.organizationId, decided.organizationId),
          eq(organizationMembers.role, 'owner'),
        ),
      )
      .orderBy(asc(organizationMembers.createdAt))
      .limit(1);
    if (owner === undefined) return 'gone';

    const locale = supportedLocale(owner.locale);
    const { email, admin } = MESSAGES[locale];
    const texts = email.reviewDecision;
    const format = (message: string): string =>
      String(
        new IntlMessageFormat(message, locale).format({
          productName: admin.shell.productName,
          name: decided.name,
          kind,
        }),
      );
    const subject = format(texts[outcome].subject);
    // Verified boundary: identifiers are UUIDs.
    const organization = encodeTypeId(ID_PREFIXES.organization, decided.organizationId as Uuid);
    const { html, text } = renderEmailLayout({
      locale,
      title: subject,
      // The note is the reviewer's own text, not a message with places to fill.
      paragraphs: [
        format(texts[outcome].body),
        format(texts.note),
        ...decided.note.split(/\n{2,}/),
      ],
      action: {
        label: format(texts.action),
        url: `${this.#admin}/organizations/${organization}/apps`,
      },
      linkHint: format(email.layout.linkHint),
      footer: format(texts.footer),
    });
    const to = owner.contactEmail ?? owner.email;
    try {
      await this.#provider.send({ to, subject, text, html });
    } catch (error) {
      if (error instanceof EmailRefusedError) return 'refused';
      throw error;
    }
    return 'sent';
  }
}
