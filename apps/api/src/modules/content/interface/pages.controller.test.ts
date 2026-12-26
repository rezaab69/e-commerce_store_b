// The routes of pages, blogs and articles over memory: what they answer, against the contracts, and
// what the audit log is told. Over HTTP and PostgreSQL: pages.int.test.ts.
import { getArticle, getBlog, getPage, listArticles, listBlogs, listPages } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { collectAuditNotes } from '../../../runtime/audit/audit-notes.ts';
import { VersionConflictException } from '../../../runtime/http/concurrency.ts';
import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import { pagesTestbed } from '../test-support/pages-testbed.ts';
import { PagesController } from './pages.controller.ts';

const input = (parts: object) => parts as never;
const IMAGE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
const imageId = encodeTypeId(ID_PREFIXES.media, IMAGE);
const BY_TITLE = { field: 'title', direction: 'asc' };
const BY_TIME = { field: 'updatedAt', direction: 'desc' };

let bed: ReturnType<typeof pagesTestbed>;
let routes: PagesController;
const views = vi.fn();

beforeEach(() => {
  bed = pagesTestbed();
  bed.usable.add(IMAGE);
  views.mockReset().mockImplementation((ids: readonly Uuid[]) =>
    Promise.resolve(
      new Map(
        ids.map((id) => [
          id,
          {
            id,
            alt: 'A lamp',
            width: 900,
            height: 600,
            image: {
              thumbnailUrl: 'https://img.example/t',
              sizes: [{ width: 320, url: 'https://img.example/320' }],
            },
          },
        ]),
      ),
    ),
  );
  routes = new PagesController(bed.useCases, { views } as never);
});

/** The code of the problem `work` ends with. */
async function codeOf(work: () => Promise<unknown>): Promise<string> {
  const failure = await work().catch((error: unknown) => error);
  if (failure instanceof VersionConflictException) return 'version_conflict';
  if (failure instanceof AppErrorException) return failure.error.code;
  throw new Error('Expected a problem');
}

describe('the page routes (CNT-002)', () => {
  const create = (body: object) => routes.createPage(input({ body }));

  it('answer a page as the contract says, and tell the audit log what it is', async () => {
    const { result: page, notes } = await collectAuditNotes(() =>
      create({
        title: 'About us',
        bodyHtml: '<p>Hello</p>',
        publishedAt: '2026-12-01T09:00:00.000Z',
        templateSuffix: 'wide',
        seo: { title: 'About', description: null },
      }),
    );
    expect(getPage.responses[200].parse(page)).toEqual(page);
    expect(page).toMatchObject({
      handle: 'about-us',
      publishedAt: '2026-12-01T09:00:00.000Z',
      templateSuffix: 'wide',
      seo: { title: 'About', description: null },
    });
    expect(notes).toEqual({ title: 'About us', handle: 'about-us' });
    expect(await routes.getPage(input({ params: { pageId: page.id } }))).toEqual(page);
  });

  it('list them with a cursor of their order', async () => {
    for (const title of ['A', 'B']) await create({ title });
    for (const sort of [BY_TITLE, BY_TIME]) {
      const list = (query: object) =>
        routes.listPages(input({ query: { limit: 1, sort, ...query } }));
      const first = await list({});
      expect(listPages.responses[200].parse(first)).toEqual(first);
      expect(first.page.hasMore).toBe(true);
      const next = await list({ cursor: first.page.nextCursor, q: 'a', ids: [first.data[0]?.id] });
      expect(next.data).toHaveLength(1);
    }
  });

  it('change and delete only the version that was read', async () => {
    const { id } = await create({ title: 'About' });
    const params = { pageId: id };
    const update = (expectedVersion: number, body: object) =>
      routes.updatePage(input({ params, body, expectedVersion }));
    const changed = await update(1, { handle: 'us', published: true });
    expect(changed).toMatchObject({ handle: 'us', version: 2 });
    expect(changed.publishedAt).not.toBeNull();
    expect(await update(2, { publishedAt: null })).toMatchObject({ publishedAt: null });
    expect(await codeOf(() => update(1, { title: 'Late' }))).toBe('version_conflict');
    const remove = (expectedVersion: number) =>
      routes.deletePage(input({ params, expectedVersion }));
    expect(await codeOf(() => remove(1))).toBe('version_conflict');
    await remove(3);
    expect(await codeOf(() => routes.getPage(input({ params })))).toBe('not_found');
  });

  it('do not find what is no page', async () => {
    const params = { pageId: encodeTypeId(ID_PREFIXES.blog, IMAGE) };
    expect(await codeOf(() => routes.getPage(input({ params })))).toBe('not_found');
  });
});

describe('the blog and article routes (CNT-003)', () => {
  const blogs = () => routes.createBlog(input({ body: { title: 'News' } }));

  it('answer a blog with how many articles it has, and what went with it', async () => {
    const blog = await blogs();
    expect(getBlog.responses[200].parse(blog)).toEqual(blog);
    const params = { blogId: blog.id };
    await routes.createArticle(input({ params, body: { title: 'First' } }));
    expect(await routes.getBlog(input({ params }))).toMatchObject({ articlesCount: 1 });
    const all = await routes.listBlogs();
    expect(listBlogs.responses[200].parse(all)).toEqual(all);
    const update = (expectedVersion: number) =>
      routes.updateBlog(input({ params, body: { title: 'Journal' }, expectedVersion }));
    expect(await update(1)).toMatchObject({ title: 'Journal', articlesCount: 1, version: 2 });
    expect(await codeOf(() => update(1))).toBe('version_conflict');
    const remove = (expectedVersion: number) =>
      routes.deleteBlog(input({ params, expectedVersion }));
    expect(await codeOf(() => remove(1))).toBe('version_conflict');
    const { notes } = await collectAuditNotes(() => remove(2));
    expect(notes).toEqual({ articles: 1 });
  });

  it('answer an article with its image, and one whose image is gone without', async () => {
    const blog = await blogs();
    const params = { blogId: blog.id };
    const article = await routes.createArticle(
      input({
        params,
        body: {
          title: 'Lamps',
          authorName: 'Ada',
          excerpt: 'Short',
          tags: ['light'],
          imageId,
          published: true,
        },
      }),
    );
    expect(getArticle.responses[200].parse(article)).toEqual(article);
    expect(article).toMatchObject({ tags: ['light'], image: { id: imageId, alt: 'A lamp' } });

    const list = (query: object) =>
      routes.listArticles(input({ params, query: { limit: 1, ...query } }));
    await routes.createArticle(input({ params, body: { title: 'More' } }));
    const first = await list({});
    expect(listArticles.responses[200].parse(first)).toEqual(first);
    expect((await list({ cursor: first.page.nextCursor, q: 'l' })).data).toHaveLength(1);

    const at = { ...params, articleId: article.id };
    views.mockResolvedValue(new Map());
    expect(await routes.getArticle(input({ params: at }))).toMatchObject({ image: null });
    const update = (expectedVersion: number, body: object) =>
      routes.updateArticle(input({ params: at, body, expectedVersion }));
    expect(await update(1, { imageId: null })).toMatchObject({ image: null, version: 2 });
    expect(await codeOf(() => update(1, {}))).toBe('version_conflict');
    const remove = (expectedVersion: number) =>
      routes.deleteArticle(input({ params: at, expectedVersion }));
    expect(await codeOf(() => remove(1))).toBe('version_conflict');
    await remove(2);
    expect(await codeOf(() => routes.getArticle(input({ params: at })))).toBe('not_found');
  });
});
