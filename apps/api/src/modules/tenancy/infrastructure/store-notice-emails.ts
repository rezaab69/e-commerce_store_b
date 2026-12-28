// The emails of a store's life in the owner's language, from the shared ICU catalog
// (`email.storeNotice` in @sb/i18n), and the job that sends each (system architecture §10.2).
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { createFormatters, MESSAGES, supportedLocale } from '@sb/i18n';
import { IntlMessageFormat } from 'intl-messageformat';
import { z } from 'zod';

import type { EmailProvider } from '../../../runtime/email/email.ts';
import { renderEmailLayout } from '../../../runtime/email/layout.ts';
import { defineJob } from '../../../runtime/queue/job.ts';
import {
  type NoticeDependencies,
  STORE_NOTICES,
  type StoreNoticeEmail,
  type StoreNoticeKind,
  type StoreNoticeSender,
} from '../application/notices.ts';

export const storeNoticeJob = defineJob({
  queue: 'email',
  name: 'email.store_notice',
  payload: z.object({
    storeId: z.uuid(),
    kind: z.enum(STORE_NOTICES),
    plan: z.string(),
    date: z.iso.datetime(),
    webhook: z.object({ name: z.string(), host: z.string() }).optional(),
  }),
});

const TEXTS = {
  trial_ending: 'trialEnding',
  renewal_ready: 'renewalReady',
  renewal_due: 'renewalDue',
  overdue: 'overdue',
  last_warning: 'lastWarning',
  stopped: 'stopped',
  closed: 'closed',
  webhook_off: 'webhookOff',
} as const satisfies Record<StoreNoticeKind, string>;

export class LocalizedStoreNoticeSender implements StoreNoticeSender {
  readonly #provider: EmailProvider;

  constructor(provider: EmailProvider) {
    this.#provider = provider;
  }

  async send(email: StoreNoticeEmail): Promise<void> {
    const locale = supportedLocale(email.locale);
    const messages = MESSAGES[locale];
    const { closed, footer, ...reminders } = messages.email.storeNotice;
    const notice = email.kind === 'closed' ? closed : reminders[TEXTS[email.kind]];
    const values = {
      storeName: email.storeName,
      plan: email.plan,
      webhook: email.webhook?.name ?? '',
      host: email.webhook?.host ?? '',
      date: createFormatters({ locale, timeZone: email.timezone }).date(email.date, 'long'),
      productName: messages.admin.shell.productName,
    };
    const format = (message: string): string =>
      String(new IntlMessageFormat(message, locale).format(values));
    const subject = format(notice.subject);
    const { html, text } = renderEmailLayout({
      locale,
      title: subject,
      paragraphs: [format(notice.body)],
      action: { label: format(notice.action), url: email.link },
      linkHint: format(messages.email.layout.linkHint),
      footer: format(footer),
    });
    await this.#provider.send({ to: email.to, subject, text, html });
  }
}

export function adminStoreLinks(adminUrl: string): NoticeDependencies['links'] {
  const base = adminUrl.replace(/\/+$/, '');
  const home = (storeId: Uuid): string =>
    `${base}/stores/${encodeTypeId(ID_PREFIXES.store, storeId)}`;
  return {
    home,
    plan: (storeId) => `${home(storeId)}/settings/plan`,
    webhooks: (storeId) => `${home(storeId)}/settings/webhooks`,
  };
}
