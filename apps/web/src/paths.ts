// Every page of the site, without its language.
import { LEGAL_DOCUMENTS } from '@sb/contracts';
import { HELP_ARTICLES } from '@sb/i18n/help';

/** The legal documents' addresses: `/legal/acceptable-use`. */
export const legalSlug = (document: string): string => document.replaceAll('_', '-');

export const legalDocumentOf = (slug: string): (typeof LEGAL_DOCUMENTS)[number] | undefined =>
  LEGAL_DOCUMENTS.find((document) => legalSlug(document) === slug);

export const PATHS: readonly string[] = Object.freeze([
  '/',
  '/features',
  '/pricing',
  '/themes',
  '/help',
  ...HELP_ARTICLES.map((slug) => `/help/${slug}`),
  '/legal',
  ...LEGAL_DOCUMENTS.map((document) => `/legal/${legalSlug(document)}`),
]);
