// The starter templates of policies (P4.11.1; CNT-005): texts of the shared catalog, in the store's
// language where the catalog has it, about the business as Settings → General describes it. Each is
// headings with paragraphs. What the merchant has not set yet stands in square brackets.
import { MESSAGES, SOURCE_LOCALE, SUPPORTED_LOCALES } from '@sb/i18n';
import { IntlMessageFormat } from 'intl-messageformat';

import type { PolicyType } from '../domain/policies.ts';

/** The business a template speaks for; what is not known is empty. */
export interface PolicyBusiness {
  readonly storeName: string;
  readonly locale: string;
  readonly legalName: string;
  readonly contactEmail: string;
  readonly address: string;
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

function escaped(text: string): string {
  return text.replaceAll(/[&<>]/gu, (character) => ESCAPES[character] ?? character);
}

export function policyTemplate(type: PolicyType, business: PolicyBusiness): string {
  const locale = SUPPORTED_LOCALES.find((known) => known === business.locale) ?? SOURCE_LOCALE;
  const { templates, missing } = MESSAGES[locale].policies;
  const values = {
    store: business.storeName,
    business: business.legalName === '' ? business.storeName : business.legalName,
    email: business.contactEmail === '' ? missing.email : business.contactEmail,
    address: business.address === '' ? missing.address : business.address,
  };
  const written = (text: string) =>
    escaped(String(new IntlMessageFormat(text, locale).format(values)));
  // Verified boundary: every template is an object of sections with these two texts.
  const sections: readonly { readonly heading: string; readonly text: string }[] = Object.values(
    templates[type],
  );
  return sections
    .map(({ heading, text }) => `<h2>${written(heading)}</h2><p>${written(text)}</p>`)
    .join('');
}
