// Invitation emails in the inviter's language (P1.4.3), as the invited person may have no account:
// texts from the shared ICU catalog (`email.invitation` in @sb/i18n), the base layout of the
// runtime, and the runtime's EmailProvider. The link carries the token in its fragment, so it
// reaches neither the admin's server nor its logs.
import { MESSAGES, SOURCE_LOCALE, SUPPORTED_LOCALES, type SupportedLocale } from '@sb/i18n';
import { IntlMessageFormat } from 'intl-messageformat';

import type { EmailProvider } from '../../../runtime/email/email.ts';
import { renderEmailLayout } from '../../../runtime/email/layout.ts';
import type {
  InvitationEmail,
  InvitationEmailSender,
  InvitationLinks,
} from '../application/ports.ts';

function supported(locale: string): SupportedLocale {
  return SUPPORTED_LOCALES.find((candidate) => candidate === locale) ?? SOURCE_LOCALE;
}

export class LocalizedInvitationEmailSender implements InvitationEmailSender {
  readonly #provider: EmailProvider;

  constructor(provider: EmailProvider) {
    this.#provider = provider;
  }

  async send(email: InvitationEmail): Promise<void> {
    const locale = supported(email.locale);
    const messages = MESSAGES[locale];
    const section = messages.email.invitation;
    const values = {
      storeName: email.storeName,
      inviterName: email.inviterName ?? '',
      hasInviter: email.inviterName === null ? 'no' : 'yes',
      productName: messages.admin.shell.productName,
    };
    const format = (message: string): string =>
      String(new IntlMessageFormat(message, locale).format(values));
    const subject = format(section.subject);
    const { html, text } = renderEmailLayout({
      locale,
      title: subject,
      paragraphs: [format(section.body), format(section.ignore)],
      action: { label: format(section.action), url: email.link },
      linkHint: format(messages.email.layout.linkHint),
      footer: format(section.footer),
    });
    await this.#provider.send({ to: email.to, subject, text, html });
  }
}

/** The admin page invitation emails link to (P1.8.1 builds it). */
export function adminInvitationLinks(adminUrl: string): InvitationLinks {
  const base = adminUrl.replace(/\/+$/, '');
  return {
    acceptInvitation: (token) => `${base}/accept-invitation#token=${encodeURIComponent(token)}`,
  };
}
