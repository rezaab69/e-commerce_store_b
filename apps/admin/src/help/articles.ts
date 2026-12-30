// Which article of the help center explains the page that somebody is on (P7.9.3): the longest
// address that the page's own begins with. `$storeId` stands for any store.
import type { HelpArticle } from '@sb/i18n/help';

const PAGES: Readonly<Record<string, HelpArticle>> = {
  '': 'start-your-store',
  '/welcome': 'start-your-store',
  '/orders': 'orders',
  '/orders/drafts': 'draft-orders',
  '/orders/abandoned': 'abandoned-checkouts',
  '/products': 'products',
  '/collections': 'collections',
  '/inventory': 'inventory',
  '/reviews': 'reviews',
  '/bulk-jobs': 'import-and-export',
  '/customers': 'customers',
  '/customers/subscribers': 'segments',
  '/segments': 'segments',
  '/discounts': 'discounts',
  '/analytics': 'analytics',
  '/content/media': 'media',
  '/content/menus': 'menus',
  '/content/pages': 'pages-and-blogs',
  '/content/blogs': 'pages-and-blogs',
  '/content/redirects': 'redirects-and-search-engines',
  '/online-store/themes': 'themes',
  '/online-store/theme-catalog': 'themes',
  '/online-store/domains': 'domains',
  '/online-store/preferences': 'redirects-and-search-engines',
  '/editor': 'editor',
  '/settings/general': 'start-your-store',
  '/settings/plan': 'plans-and-invoices',
  '/settings/staff': 'staff',
  '/settings/locations': 'inventory',
  '/settings/customer-accounts': 'customers',
  '/settings/checkout': 'checkout',
  '/settings/custom-data': 'custom-data',
  '/settings/invoices': 'invoices',
  '/settings/notifications': 'emails',
  '/settings/payments': 'payments',
  '/settings/policies': 'policies',
  '/settings/reviews': 'reviews',
  '/settings/shipping': 'shipping',
  '/settings/taxes': 'taxes',
  '/settings/tracking': 'tracking-and-consent',
  '/settings/audit-log': 'audit-log',
  '/settings/api-tokens': 'api-tokens',
  '/settings/webhooks': 'webhooks',
  '/settings/apps': 'apps',
  '/apps': 'apps',
  '/marketplace': 'apps',
};

export function articleFor(pathname: string): HelpArticle {
  if (pathname.startsWith('/account')) return 'account-security';
  if (/^\/(?:apps|organizations)\//.test(pathname)) return 'apps';
  const inStore = /^\/stores\/store_[^/]+(\/.*)?$/.exec(pathname);
  if (inStore === null) return 'start-your-store';
  const segments = (inStore[1] ?? '').split('/');
  for (let length = segments.length; length > 0; length -= 1) {
    const article = PAGES[segments.slice(0, length).join('/')];
    if (article !== undefined) return article;
  }
  return 'start-your-store';
}
