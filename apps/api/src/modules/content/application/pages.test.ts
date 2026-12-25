import type { Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { pagesTestbed } from '../test-support/pages-testbed.ts';
import { BLOGS_MAX } from './pages.ts';

const IMAGE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;

let bed: ReturnType<typeof pagesTestbed>;
beforeEach(() => {
  bed = pagesTestbed();
});

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(`Expected success, got ${JSON.stringify(result.error)}`);
  return result.value;
}

const redirects = () =>
  [...bed.storedRedirects.rows.values()].map(({ from, to, kind }) => [from, to, kind]);

describe('pages (CNT-002)', () => {
  it('begin hidden, sanitized, at an address made from the title', async () => {
    const page = value(
      await bed.useCases.createPage({
        title: 'About us',
        bodyHtml: '<p>Hello</p><script>x()</script>',
        seoTitle: '',
      }),
    );
    expect(page).toMatchObject({
      handle: 'about-us',
      bodyHtml: '<p>Hello</p>',
      seoTitle: null,
      publishedAt: null,
      version: 1,
    });
    const second = value(await bed.useCases.createPage({ title: 'About us', published: true }));
    expect(second).toMatchObject({ handle: 'about-us-2', publishedAt: bed.clock.now() });
    expect(bed.events).toEqual(['page.created about-us', 'page.created about-us-2']);
  });

  it('refuse a handle that is taken, and find another for a title', async () => {
    await bed.useCases.createPage({ title: 'About', handle: 'about' });
    expect(await bed.useCases.createPage({ title: 'x', handle: 'about' })).toMatchObject({
      ok: false,
      error: { code: 'conflict', issues: [{ path: 'handle', code: 'taken' }] },
    });
    // Taken by another request between the look and the write.
    bed.pages.takenOnWrite.add('contact');
    expect(value(await bed.useCases.createPage({ title: 'Contact' })).handle).toBe('contact');
  });

  it('change at the version that was read, and keep what is not named', async () => {
    const { id } = value(await bed.useCases.createPage({ title: 'About', bodyHtml: '<p>A</p>' }));
    const changed = value(await bed.useCases.updatePage(id, 1, { templateSuffix: 'wide' }));
    expect(changed).toMatchObject({
      kind: 'changed',
      document: { version: 2, bodyHtml: '<p>A</p>', templateSuffix: 'wide' },
    });
    expect(value(await bed.useCases.updatePage(id, 1, { title: 'B' }))).toMatchObject({
      kind: 'conflict',
      current: { version: 2 },
    });
    expect(value(await bed.useCases.deletePage(id, 1))).toMatchObject({ kind: 'conflict' });
    expect(value(await bed.useCases.deletePage(id, 2))).toEqual({ kind: 'deleted' });
    expect(await bed.useCases.getPage(id)).toMatchObject({ error: { code: 'not_found' } });
    expect(await bed.useCases.updatePage(id, 2, {})).toMatchObject({ ok: false });
    expect(await bed.useCases.deletePage(id, 2)).toMatchObject({ ok: false });
  });

  it('leave a redirect at an old address that shoppers saw (CNT-004)', async () => {
    const { id } = value(await bed.useCases.createPage({ title: 'Draft' }));
    await bed.useCases.updatePage(id, 1, { handle: 'still-draft' });
    expect(redirects()).toEqual([]);
    await bed.useCases.updatePage(id, 2, { published: true });
    await bed.useCases.updatePage(id, 3, { handle: 'über-uns' });
    await bed.useCases.updatePage(id, 4, { handle: 'about' });
    expect(redirects()).toEqual([
      ['/pages/still-draft', '/pages/about', 'auto'],
      ['/pages/über-uns', '/pages/about', 'auto'],
    ]);
    // Back at an address it had: that one shows the page again.
    await bed.useCases.updatePage(id, 5, { handle: 'still-draft' });
    expect(redirects()).toEqual([
      ['/pages/über-uns', '/pages/still-draft', 'auto'],
      ['/pages/about', '/pages/still-draft', 'auto'],
    ]);
  });
});

describe('blogs and articles (CNT-003)', () => {
  async function blogWithArticle() {
    const blog = value(await bed.useCases.createBlog({ title: 'News' }));
    const article = value(
      await bed.useCases.createArticle(blog.id, {
        title: 'Opening day',
        tags: ['Shop', 'shop', 'Berlin'],
        authorName: 'Ada',
        published: true,
      }),
    );
    return { blog, article };
  }

  it('have articles with their own handles in each blog', async () => {
    const { blog, article } = await blogWithArticle();
    expect(article).toMatchObject({ handle: 'opening-day', tags: ['Shop', 'Berlin'] });
    const other = value(await bed.useCases.createBlog({ title: 'Recipes' }));
    const same = value(await bed.useCases.createArticle(other.id, { title: 'Opening day' }));
    expect(same.handle).toBe('opening-day');
    expect(await bed.useCases.listBlogs()).toMatchObject([
      { blog: { handle: 'news' }, articles: 1 },
      { blog: { handle: 'recipes' }, articles: 1 },
    ]);
    expect(await bed.useCases.articlesOf(blog.id)).toBe(1);
    // An article is found in its own blog only.
    expect(await bed.useCases.getArticle(other.id, article.id)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(await bed.useCases.deleteArticle(other.id, article.id, 1)).toMatchObject({ ok: false });
    expect(await bed.useCases.updateArticle(other.id, article.id, 1, {})).toMatchObject({
      ok: false,
    });
    expect(await bed.useCases.createArticle(article.id, { title: 'x' })).toMatchObject({
      ok: false,
    });
  });

  it('redirect the addresses of a blog and its articles when it is renamed', async () => {
    const { blog, article } = await blogWithArticle();
    await bed.useCases.createArticle(blog.id, { title: 'Hidden' });
    await bed.useCases.updateBlog(blog.id, 1, { handle: 'journal' });
    await bed.useCases.updateArticle(blog.id, article.id, 1, { handle: 'first-day' });
    expect(redirects()).toEqual([
      ['/blogs/news', '/blogs/journal', 'auto'],
      ['/blogs/news/opening-day', '/blogs/journal/first-day', 'auto'],
      ['/blogs/journal/opening-day', '/blogs/journal/first-day', 'auto'],
    ]);
  });

  it('show only ready images, and let go of a deleted one', async () => {
    const { blog, article } = await blogWithArticle();
    const change = { imageMediaId: IMAGE };
    expect(await bed.useCases.updateArticle(blog.id, article.id, 1, change)).toMatchObject({
      error: { code: 'validation_error', issues: [{ path: 'imageId' }] },
    });
    bed.usable.add(IMAGE);
    value(await bed.useCases.updateArticle(blog.id, article.id, 1, change));
    expect(await bed.useCases.mediaUses(IMAGE)).toBe(1);
    await bed.useCases.releaseMedia(IMAGE);
    expect(await bed.useCases.mediaUses(IMAGE)).toBe(0);
    expect(bed.events.at(-1)).toBe('article opening-day');
  });

  it('are at most as many blogs as a store may have', async () => {
    for (let n = 0; n < BLOGS_MAX; n += 1) {
      value(await bed.useCases.createBlog({ title: `Blog ${String(n)}` }));
    }
    expect(await bed.useCases.createBlog({ title: 'One more' })).toMatchObject({
      error: { code: 'conflict' },
    });
  });
});
