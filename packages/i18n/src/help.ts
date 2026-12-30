// The articles of the help center (P7.9.3), one address each: `<site>/<language>/help/<slug>`. The
// admin links to them from its screens and the site shows them (apps/web/content/help); its test
// keeps the two together.
export const HELP_ARTICLES = [
  'start-your-store',
  'launch-your-store',
  'plans-and-invoices',
  'move-your-store',
  'products',
  'inventory',
  'collections',
  'media',
  'import-and-export',
  'custom-data',
  'reviews',
  'themes',
  'editor',
  'pages-and-blogs',
  'menus',
  'policies',
  'domains',
  'redirects-and-search-engines',
  'tracking-and-consent',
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
  'customers',
  'segments',
  'personal-data',
  'emails',
  'analytics',
  'staff',
  'account-security',
  'audit-log',
  'close-or-export',
  'headless',
  'api-tokens',
  'webhooks',
  'apps',
  'get-help',
] as const;

export type HelpArticle = (typeof HELP_ARTICLES)[number];

export const isHelpArticle = (value: string): value is HelpArticle =>
  HELP_ARTICLES.some((slug) => slug === value);
