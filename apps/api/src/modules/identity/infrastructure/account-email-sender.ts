// Account emails in the account's language (P1.1.6): texts from the shared ICU catalog
// (`email.*` in @sb/i18n), the base layout of the runtime, and the runtime's EmailProvider. Links
// carry the token in the fragment, so it reaches neither the admin's server nor its logs.
import { MESSAGES, SOURCE_LOCALE, SUPPORTED_LOCALES, type SupportedLocale } from '@sb/i18n';
import { describeUserAgent } from '@sb/core';
import { IntlMessageFormat } from 'intl-messageformat';

import type { EmailProvider } from '../../../runtime/email/email.ts';
import { renderEmailLayout } from '../../../runtime/email/layout.ts';
import type {
  AccountEmail,
  AccountEmailKind,
  AccountEmailSender,
  AccountLinks,
  SignInRecord,
} from '../application/ports.ts';

const SECTIONS = {
  verify_email: 'verifyEmail',
  account_exists: 'accountExists',
  password_reset: 'passwordReset',
  new_device: 'newDevice',
  mfa_enabled: 'mfaEnabled',
  mfa_disabled: 'mfaDisabled',
  recovery_code_used: 'recoveryCodeUsed',
} as const satisfies Record<AccountEmailKind, string>;

function supported(locale: string): SupportedLocale {
  return SUPPORTED_LOCALES.find((candidate) => candidate === locale) ?? SOURCE_LOCALE;
}

/** Where and when somebody signed in; the time in UTC, since an account has no time zone. */
function signInValues(
  signIn: SignInRecord | null,
  locale: string,
): { readonly device: string; readonly ip: string; readonly time: string } {
  if (signIn === null) return { device: '', ip: '', time: '' };
  const { browser, system } = describeUserAgent(signIn.userAgent);
  const time = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(signIn.occurredAt);
  return {
    device: [browser, system].filter((part) => part !== null).join(', ') || '–',
    ip: signIn.ip ?? '–',
    time: `${time} UTC`,
  };
}

export class LocalizedAccountEmailSender implements AccountEmailSender {
  readonly #provider: EmailProvider;

  constructor(provider: EmailProvider) {
    this.#provider = provider;
  }

  async send(email: AccountEmail): Promise<void> {
    const locale = supported(email.locale);
    const messages = MESSAGES[locale];
    const section = messages.email[SECTIONS[email.kind]];
    const values = {
      name: email.name,
      productName: messages.admin.shell.productName,
      ...signInValues(email.signIn, locale),
    };
    const format = (message: string): string =>
      String(new IntlMessageFormat(message, locale).format(values));
    const subject = format(section.subject);
    const { html, text } = renderEmailLayout({
      locale,
      title: subject,
      paragraphs: [format(section.greeting), format(section.body), format(section.ignore)],
      action: { label: format(section.action), url: email.link },
      linkHint: format(messages.email.layout.linkHint),
      footer: format(messages.email.layout.footer),
    });
    await this.#provider.send({ to: email.to, subject, text, html });
  }
}

/** The admin pages account emails link to (P1.8.1 builds them). */
export function adminAccountLinks(adminUrl: string): AccountLinks {
  const base = adminUrl.replace(/\/+$/, '');
  return {
    verifyEmail: (token) => `${base}/verify-email#token=${encodeURIComponent(token)}`,
    resetPassword: (token) => `${base}/reset-password#token=${encodeURIComponent(token)}`,
    signIn: () => `${base}/sign-in`,
    security: () => `${base}/account/security`,
  };
}
