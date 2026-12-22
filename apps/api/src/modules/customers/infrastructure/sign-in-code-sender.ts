// The email with a sign-in code (IDN-013), in the customer's language or the store's: texts from the
// shared ICU catalog (`email.signInCode` in @sb/i18n), the base layout and the EmailProvider of the
// runtime. The code stands in the subject too, where a phone's notification shows it.
import { MESSAGES, SOURCE_LOCALE, SUPPORTED_LOCALES, type SupportedLocale } from '@sb/i18n';
import { IntlMessageFormat } from 'intl-messageformat';

import type { EmailProvider } from '../../../runtime/email/email.ts';
import { renderEmailLayout } from '../../../runtime/email/layout.ts';
import type { SignInCodeEmail, SignInCodeSender } from '../application/ports.ts';

function supported(locale: string): SupportedLocale {
  return SUPPORTED_LOCALES.find((candidate) => candidate === locale) ?? SOURCE_LOCALE;
}

export class LocalizedSignInCodeSender implements SignInCodeSender {
  readonly #provider: EmailProvider;

  constructor(provider: EmailProvider) {
    this.#provider = provider;
  }

  async send({ to, code, storeName, locale: wanted }: SignInCodeEmail): Promise<void> {
    const locale = supported(wanted);
    const messages = MESSAGES[locale];
    const section = messages.email.signInCode;
    const format = (message: string): string =>
      String(new IntlMessageFormat(message, locale).format({ code, storeName }));
    const { html, text } = renderEmailLayout({
      locale,
      title: format(section.title),
      paragraphs: [format(section.body), format(section.ignore)],
      code,
      linkHint: format(messages.email.layout.linkHint),
      footer: format(section.footer),
    });
    await this.#provider.send({ to, subject: format(section.subject), text, html });
  }
}
