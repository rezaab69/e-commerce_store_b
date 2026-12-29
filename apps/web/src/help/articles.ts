// The help center's table of contents (P7.9.3). The slugs are `HELP_ARTICLES` of @sb/i18n, which the
// admin links to; each has a Markdown file per language in content/help/.
import type { HelpArticle } from '@sb/i18n/help';

export const HELP_CATEGORIES = [
  'start',
  'products',
  'store',
  'selling',
  'customers',
  'account',
] as const;
export type HelpCategory = (typeof HELP_CATEGORIES)[number];

export const CONTENTS: Readonly<Record<HelpCategory, readonly HelpArticle[]>> = Object.freeze({
  start: ['start-your-store', 'launch-your-store', 'plans-and-invoices', 'move-your-store'],
  products: [
    'products',
    'inventory',
    'collections',
    'media',
    'import-and-export',
    'custom-data',
    'reviews',
  ],
  store: [
    'themes',
    'editor',
    'pages-and-blogs',
    'menus',
    'policies',
    'domains',
    'redirects-and-search-engines',
    'tracking-and-consent',
  ],
  selling: [
    'payments',
    'shipping',
    'taxes',
    'checkout',
    'discounts',
    'orders',
    'fulfill-orders',
    'refunds',
    'draft-orders',
    'invoices',
    'abandoned-checkouts',
  ],
  customers: ['customers', 'segments', 'personal-data', 'emails', 'analytics'],
  account: [
    'staff',
    'account-security',
    'audit-log',
    'close-or-export',
    'headless',
    'api-tokens',
    'webhooks',
    'apps',
    'get-help',
  ],
});

export const categoryOf = (slug: HelpArticle): HelpCategory =>
  HELP_CATEGORIES.find((category) => CONTENTS[category].includes(slug)) ?? 'start';
