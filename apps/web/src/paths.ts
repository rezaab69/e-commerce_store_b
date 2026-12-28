// Every page of the site, without its language.
import { LEGAL_DOCUMENTS } from '@sb/contracts';
import { HELP_ARTICLES } from '@sb/i18n/help';

import { GUIDES } from './developers/guides.ts';
import { API_NAMES } from './developers/reference.ts';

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
  '/developers',
  ...GUIDES.map((slug) => `/developers/${slug}`),
  ...API_NAMES.map((name) => `/developers/reference/${name}`),
  '/legal',
  ...LEGAL_DOCUMENTS.map((document) => `/legal/${legalSlug(document)}`),
]);
