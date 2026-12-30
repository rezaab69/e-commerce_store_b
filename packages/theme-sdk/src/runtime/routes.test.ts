import { describe, expect, it } from 'vitest';

import { matchRoute, pathSegments } from './routes.ts';

const segments = (value: string) => (value === '/' ? [] : value.slice(1).split('/'));

describe('matchRoute', () => {
  it.each([
    ['/', 'index', null],
    ['/products/desk-lamp', 'product', { type: 'product', handle: 'desk-lamp' }],
    ['/collections', 'list-collections', null],
    ['/collections/lamps', 'collection', { type: 'collection', handle: 'lamps' }],
    ['/search', 'search', null],
    ['/pages/about', 'page', { type: 'page', handle: 'about' }],
    ['/blogs/news', 'blog', { type: 'blog', handle: 'news' }],
    ['/blogs/news/launch', 'article', { type: 'article', handle: 'launch', parent: 'news' }],
    ['/policies/refund-policy', 'policy', { type: 'policy', handle: 'refund-policy' }],
    ['/cart', 'cart', null],
    ['/password', 'password', null],
  ])('renders %s with the %s template', (value, templateKey, resource) => {
    expect(matchRoute(segments(value))).toMatchObject({ kind: 'template', templateKey, resource });
  });

  it('gives each route its cache class, and says which read the query', () => {
    expect(matchRoute([])).toMatchObject({ cacheClass: 'public', readsQuery: false });
    expect(matchRoute(['search'])).toMatchObject({ cacheClass: 'public-short', readsQuery: true });
    expect(matchRoute(['collections', 'lamps'])).toMatchObject({ readsQuery: true });
    expect(matchRoute(['cart'])).toMatchObject({ cacheClass: 'private' });
  });

  it.each([
    '/products',
    '/products/a/b',
    '/collections/a/b',
    '/search/more',
    '/pages',
    '/blogs',
    '/blogs/a/b/c',
    '/policies',
    '/cart/x',
    '/checkout',
    '/account',
    '/live/store_x',
    '/products/',
    '/anything-else',
  ])('answers %s as not found', (value) => {
    expect(matchRoute(segments(value))).toEqual({ kind: 'not-found' });
  });

  it('is not fooled by an empty segment', () => {
    expect(matchRoute(['', 'products'])).toEqual({ kind: 'not-found' });
  });
});

describe('pathSegments', () => {
  it.each([
    ['/', []],
    ['/products/desk-lamp', ['products', 'desk-lamp']],
    ['/products/desk-lamp/', ['products', 'desk-lamp']],
    ['/products/%DA%86%D8%B1%D8%A7%D8%BA', ['products', 'چراغ']],
    ['/pages/a%2Fb', ['pages', 'a/b']],
    ['//products', ['', 'products']],
  ])('splits %s and decodes it', (pathname, expected) => {
    expect(pathSegments(pathname)).toEqual(expected);
  });

  it('gives nothing for a path that does not decode', () => {
    expect(pathSegments('/products/%E0%A4%A')).toBeNull();
  });
});
