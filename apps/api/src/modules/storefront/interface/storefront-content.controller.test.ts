// What shoppers' storefronts read of a store's content, over memory: bodies against the contracts,
// and the cache tags that bring each change to them. Over HTTP: pages.int.test.ts.
import {
  cacheTags,
  getStorefrontArticle,
  getStorefrontBlog,
  getStorefrontPage,
  listStorefrontArticles,
  listStorefrontBlogs,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, manualClock, type Uuid } from '@sb/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import { ShownContent } from '../../content/index.ts';
import { StorefrontContentController } from './storefront-content.controller.ts';

const input = (parts: object) => parts as never;
const uuid = (n: number) => `0193c0a0-0000-7000-8000-00000000020${String(n)}` as Uuid;
const NOW = new Date('2026-12-24T12:00:00.000Z');
const [STORE, PAGE, BLOG, ARTICLE, OLDER, IMAGE] = [1, 2, 3, 4, 5, 6].map(uuid) as [
  Uuid,
  Uuid,
  Uuid,
  Uuid,
  Uuid,
  Uuid,
];
const caller = {
  context: { storeId: STORE },
  profile: { id: STORE },
  previewThemeId: null,
  ownOrigins: [],
} as never;

const document = (id: Uuid, handle: string) => ({
  id,
  handle,
  title: handle,
  seoTitle: null,
  seoDescription: 'What it is',
  templateSuffix: null,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
});
const page = { ...document(PAGE, 'about'), bodyHtml: '<p>Us</p>', publishedAt: NOW };
const blog = document(BLOG, 'news');
const article = (id: Uuid, handle: string, imageMediaId: Uuid | null) => ({
  ...document(id, handle),
  blogId: BLOG,
  bodyHtml: '<p>Text</p>',
  excerpt: null,
  authorName: 'Ada',
  tags: ['light'],
  imageMediaId,
  publishedAt: NOW,
});

const repository = {
  page: vi.fn(),
  pages: vi.fn(),
  blog: vi.fn(),
  blogs: vi.fn(),
  articles: vi.fn(),
  article: vi.fn(),
  counts: vi.fn(),
  entries: vi.fn(),
};
const images = vi.fn();
const target = vi.fn();
let routes: StorefrontContentController;
let shown: ShownContent;

beforeEach(() => {
  repository.page.mockReset().mockResolvedValue(page);
  repository.pages.mockReset().mockResolvedValue([page]);
  repository.blog.mockReset().mockResolvedValue(blog);
  repository.blogs.mockReset().mockResolvedValue([blog]);
  repository.articles
    .mockReset()
    .mockResolvedValue([article(ARTICLE, 'lamps', IMAGE), article(OLDER, 'older', null)]);
  repository.article.mockReset().mockResolvedValue(article(ARTICLE, 'lamps', null));
  images.mockReset().mockResolvedValue([]);
  target.mockReset().mockResolvedValue('/pages/about');
  shown = new ShownContent(manualClock(NOW), () => repository);
  routes = new StorefrontContentController(
    { run: (_context: unknown, work: () => unknown) => work() } as never,
    shown,
    { target } as never,
    { images } as never,
  );
});

const storeTag = cacheTags.store(encodeTypeId(ID_PREFIXES.store, STORE));
const pageId = encodeTypeId(ID_PREFIXES.page, PAGE);
const blogTag = cacheTags.blog(encodeTypeId(ID_PREFIXES.blog, BLOG));

describe('pages', () => {
  it('are found by handle or identifier, as they are published now', async () => {
    const { body, tags, freshness } = await routes.page(
      caller,
      input({ params: { pageHandle: 'about' } }),
    );
    expect(getStorefrontPage.responses[200].parse(body)).toEqual(body);
    expect(tags).toEqual([storeTag, cacheTags.page(pageId)]);
    expect(freshness).toBe('tagged');
    expect(repository.page).toHaveBeenLastCalledWith({ handle: 'about' }, NOW);
    await routes.page(caller, input({ params: { pageHandle: pageId } }));
    expect(repository.page).toHaveBeenLastCalledWith({ id: PAGE }, NOW);
    repository.page.mockResolvedValue(null);
    await expect(
      routes.page(caller, input({ params: { pageHandle: 'gone' } })),
    ).rejects.toBeInstanceOf(AppErrorException);
  });

  it('that are asked for by identifier are tagged, also those not shown', async () => {
    const hidden = encodeTypeId(ID_PREFIXES.page, OLDER);
    const { body, tags } = await routes.pages(caller, input({ query: { ids: [pageId, hidden] } }));
    expect(body.data).toEqual([{ id: pageId, handle: 'about', title: 'about' }]);
    expect(tags).toEqual([storeTag, cacheTags.page(pageId), cacheTags.page(hidden)]);
    expect((await routes.pages(caller, input({ query: {} }))).body).toEqual({ data: [] });
  });
});

describe('blogs and articles', () => {
  it('are tagged by blog, and lists of them are fresh for a moment only', async () => {
    const all = await routes.blogs(caller);
    expect(listStorefrontBlogs.responses[200].parse(all.body)).toEqual(all.body);
    expect(all).toMatchObject({ tags: [storeTag, blogTag], freshness: 'brief' });
    const one = await routes.blog(caller, input({ params: { blogHandle: 'news' } }));
    expect(getStorefrontBlog.responses[200].parse(one.body)).toEqual(one.body);
    expect(one).toMatchObject({ tags: [storeTag, blogTag], freshness: 'tagged' });
  });

  it('come a page at a time, each image asked for once', async () => {
    const list = (query: object) =>
      routes.articles(
        caller,
        input({ params: { blogHandle: 'news' }, query: { limit: 1, ...query } }),
      );
    const first = await list({});
    expect(listStorefrontArticles.responses[200].parse(first.body)).toEqual(first.body);
    expect(first.body.page.hasMore).toBe(true);
    expect(first.body.data.map(({ handle }) => handle)).toEqual(['lamps']);
    expect(images).toHaveBeenLastCalledWith({ storeId: STORE }, [IMAGE]);
    await list({ cursor: first.body.page.nextCursor });
    expect(repository.articles).toHaveBeenLastCalledWith(
      { blogId: BLOG, tag: null, after: { publishedAt: NOW, id: ARTICLE }, limit: 2 },
      NOW,
    );
    await list({ tag: 'light' });
    expect(repository.articles.mock.lastCall?.[0]).toMatchObject({ tag: 'light', after: null });
  });

  it('are tagged by article too, and not found without the blog or the article', async () => {
    const params = { blogHandle: 'news', articleHandle: 'lamps' };
    const read = () => routes.article(caller, input({ params }));
    const { body, tags } = await read();
    expect(getStorefrontArticle.responses[200].parse(body)).toEqual(body);
    expect(tags).toEqual([
      storeTag,
      cacheTags.article(encodeTypeId(ID_PREFIXES.article, ARTICLE)),
      blogTag,
    ]);
    repository.article.mockResolvedValue(null);
    await expect(read()).rejects.toBeInstanceOf(AppErrorException);
    repository.blog.mockResolvedValue(null);
    await expect(read()).rejects.toBeInstanceOf(AppErrorException);
    await expect(
      routes.articles(caller, input({ params, query: { limit: 1 } })),
    ).rejects.toBeInstanceOf(AppErrorException);
  });
});

describe('redirects and the sitemap', () => {
  it('answer where an address leads, for as long as no redirect changes', async () => {
    const { body, tags } = await routes.redirect(caller, input({ query: { path: '/old' } }));
    expect(body).toEqual({ to: '/pages/about' });
    expect(tags).toEqual([storeTag, cacheTags.redirects(encodeTypeId(ID_PREFIXES.store, STORE))]);
  });

  it('count and list what is published now', async () => {
    repository.counts.mockResolvedValue({ pages: 1, blogs: 1, articles: 2 });
    repository.entries.mockResolvedValue([{ handle: 'about', updatedAt: NOW }]);
    expect(await shown.counts()).toEqual({ pages: 1, blogs: 1, articles: 2 });
    expect(await shown.entries('pages', { offset: 0, limit: 10 })).toHaveLength(1);
    expect(repository.entries).toHaveBeenCalledWith('pages', { offset: 0, limit: 10 }, NOW);
  });
});
