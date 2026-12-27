import { expect, it } from 'vitest';

import { articleFor } from './articles.ts';

const STORE = '/stores/store_01h455vb4pex5vsknk084sn02q';

it.each([
  [STORE, 'start-your-store'],
  [`${STORE}/orders/drafts/new`, 'draft-orders'],
  [`${STORE}/orders/ord_1`, 'orders'],
  [`${STORE}/settings/policies/refund`, 'policies'],
  [`${STORE}/settings`, 'start-your-store'],
  [`${STORE}/editor/thi_1`, 'editor'],
  ['/stores/new', 'start-your-store'],
  ['/account/security', 'account-security'],
])('explains %s with "%s"', (path, article) => {
  expect(articleFor(path)).toBe(article);
});

it('has an article for every page of a store, and the first one only where a store begins', () => {
  const pages = Object.keys(import.meta.glob('../routes/_app/stores/$storeId/**/*.tsx'))
    .map((file) => file.replace('../routes/_app/stores/$storeId', '').replace(/\.tsx$/, ''))
    .filter((page) => page !== '/route')
    .map((page) => page.replace(/\/index$/, ''));

  expect(pages.length).toBeGreaterThan(50);
  expect(pages.filter((page) => articleFor(`${STORE}${page}`) === 'start-your-store')).toEqual([
    '',
    '/settings/general',
    '/settings',
    '/welcome',
  ]);
});
