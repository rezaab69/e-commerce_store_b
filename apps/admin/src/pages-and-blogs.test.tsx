// Content → Pages, Blogs and Redirects (P5-WP6; CNT-002 to CNT-004).
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ARTICLE, BLOG, fakeApi, IDS, me, PAGE, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const CONTENT = `/stores/${IDS.store}/content`;

/** The text of a rich-text editor is not typed in jsdom: the other fields stand for it. */
const field = (name: string) => screen.findByRole('textbox', { name });

describe('Content → Pages (P5.6.1)', () => {
  it('lists pages with their address and visibility', async () => {
    const hidden = { ...PAGE, id: `${PAGE.id.slice(0, -1)}r`, title: 'Draft', publishedAt: null };
    const later = {
      ...PAGE,
      id: `${PAGE.id.slice(0, -1)}s`,
      title: 'Soon',
      publishedAt: '2999-01-01T00:00:00.000Z',
    };
    const api = fakeApi({
      listPages: () =>
        Promise.resolve({
          data: [PAGE, hidden, later],
          page: { nextCursor: null, hasMore: false },
        }),
    });
    renderAdmin(`${CONTENT}/pages`, api);
    const table = await screen.findByRole('table', { name: 'Pages' });
    expect(within(table).getByRole('link', { name: 'About us' })).toBeTruthy();
    expect(within(table).getAllByText('/pages/about-us')).toHaveLength(3);
    expect(within(table).getByText('Visible')).toBeTruthy();
    expect(within(table).getByText('Hidden')).toBeTruthy();
    expect(within(table).getByText(/^From .*2999/)).toBeTruthy();
  });

  it('creates a page, visible at once', async () => {
    const api = fakeApi({ createPage: () => Promise.resolve(PAGE) });
    const { user } = renderAdmin(`${CONTENT}/pages/new`, api);
    await user.type(await field('Title'), 'About us');
    await user.click(screen.getByRole('checkbox', { name: 'Visible in the store' }));
    await user.click(screen.getByRole('button', { name: 'Create page' }));
    await waitFor(() => {
      expect(api.createPage).toHaveBeenCalledWith({
        params: { storeId: IDS.store },
        body: {
          title: 'About us',
          bodyHtml: '',
          templateSuffix: null,
          seo: { title: null, description: null },
          published: true,
        },
      });
    });
    expect(await screen.findByText('Page created')).toBeTruthy();
  });

  it('asks for a title, and shows what the API refuses at its field', async () => {
    const api = fakeApi({
      updatePage: () =>
        Promise.reject(
          problem(409, {
            code: 'conflict',
            errors: [{ path: 'handle', code: 'taken', message: 'Taken.' }],
          }),
        ),
    });
    const { user } = renderAdmin(`${CONTENT}/pages/${IDS.page}`, api);
    const title = await field('Title');
    await user.clear(title);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Give it a title.')).toBeTruthy();
    expect(api.updatePage).not.toHaveBeenCalled();
    await user.type(title, 'About');
    const handle = screen.getByRole('textbox', { name: 'URL handle' });
    await user.clear(handle);
    await user.type(handle, 'contact');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Something else has this handle. Choose another.')).toBeTruthy();
  });

  it('offers the alternate templates of the published theme (THM-010)', async () => {
    const api = fakeApi({
      listThemeTemplates: () =>
        Promise.resolve({
          data: ['page', 'page.wide', 'product.gift'].map((key) => ({
            key,
            version: 1,
            updatedAt: PAGE.updatedAt,
          })),
        }),
      updatePage: ({ body }) =>
        Promise.resolve({ ...PAGE, templateSuffix: body.templateSuffix ?? null, version: 3 }),
    });
    const { user } = renderAdmin(`${CONTENT}/pages/${IDS.page}`, api);
    await screen.findByText('Templates of your published theme.');
    await user.click(screen.getByRole('combobox', { name: 'Shown with' }));
    expect(screen.queryByRole('option', { name: 'gift' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'wide' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(api.updatePage).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedVersion: PAGE.version,
          body: expect.objectContaining({
            templateSuffix: 'wide',
            // Untouched, to the second.
            publishedAt: PAGE.publishedAt,
          }) as unknown,
        }),
      );
    });
  });

  it('settles a conflict, and deletes after asking', async () => {
    const theirs = { ...PAGE, title: 'About the shop', version: 5 };
    const api = fakeApi({
      updatePage: () => Promise.reject(problem(412, { code: 'version_conflict', current: theirs })),
      deletePage: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(`${CONTENT}/pages/${IDS.page}`, api);
    await user.type(await field('Title'), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Reload theirs' }));
    expect((await screen.findByRole<HTMLInputElement>('textbox', { name: 'Title' })).value).toBe(
      'About the shop',
    );
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Delete page' }));
    await waitFor(() => {
      expect(api.deletePage).toHaveBeenCalledWith({
        params: { storeId: IDS.store, pageId: IDS.page },
        expectedVersion: 5,
      });
    });
    expect(await screen.findByRole('table', { name: 'Pages' })).toBeTruthy();
  });

  it('is read-only for a role that may not change content', async () => {
    const api = fakeApi({
      getMe: () =>
        Promise.resolve(
          me({ stores: [storeOfMe({ permissions: ['store:read', 'content:read'] })] }),
        ),
    });
    renderAdmin(`${CONTENT}/pages/${IDS.page}`, api);
    expect(await screen.findByText(/your role does not let you change it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });
});

describe('Content → Blogs (P5.6.2)', () => {
  it('makes a blog, and lists its articles', async () => {
    const api = fakeApi({ createBlog: () => Promise.resolve(BLOG) });
    const { user } = renderAdmin(`${CONTENT}/blogs`, api);
    expect(await screen.findByRole('link', { name: 'News' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add blog' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add blog' });
    await user.click(within(dialog).getByRole('button', { name: 'Create blog' }));
    expect(await within(dialog).findByText('Give it a title.')).toBeTruthy();
    await user.type(within(dialog).getByRole('textbox', { name: 'Title' }), 'News');
    await user.click(within(dialog).getByRole('button', { name: 'Create blog' }));
    const table = await screen.findByRole('table', { name: 'Articles' });
    expect(within(table).getByRole('link', { name: 'Opening day' })).toBeTruthy();
    expect(within(table).getByText('Ada')).toBeTruthy();
  });

  it('changes and deletes a blog at its version', async () => {
    const api = fakeApi({
      updateBlog: () =>
        Promise.reject(
          problem(409, {
            code: 'conflict',
            errors: [{ path: 'handle', code: 'taken', message: 'Taken.' }],
          }),
        ),
      deleteBlog: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(`${CONTENT}/blogs/${IDS.blog}`, api);
    await user.click(await screen.findByRole('button', { name: 'Edit blog' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit blog' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText(/has this handle/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Delete blog' }));
    const asking = await screen.findByRole('alertdialog');
    expect(within(asking).getByText(/Its article goes with it/)).toBeTruthy();
    await user.click(within(asking).getByRole('button', { name: 'Delete blog' }));
    await waitFor(() => {
      expect(api.deleteBlog).toHaveBeenCalledWith({
        params: { storeId: IDS.store, blogId: IDS.blog },
        expectedVersion: BLOG.version,
      });
    });
  });

  it('edits an article with its author, tags and summary', async () => {
    const api = fakeApi({
      updateArticle: () => Promise.resolve({ ...ARTICLE, version: 3 }),
    });
    const { user } = renderAdmin(`${CONTENT}/blogs/${IDS.blog}/articles/${IDS.article}`, api);
    const tags = await field('Tags');
    await user.type(tags, ', Berlin');
    await user.type(screen.getByRole('textbox', { name: 'Summary' }), 'We open.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(api.updateArticle).toHaveBeenCalledWith(
        expect.objectContaining({
          params: { storeId: IDS.store, blogId: IDS.blog, articleId: IDS.article },
          body: expect.objectContaining({
            tags: ['Shop', 'Berlin'],
            excerpt: 'We open.',
            authorName: 'Ada',
            imageId: null,
          }) as unknown,
        }),
      );
    });
    expect(await screen.findByText('Article saved')).toBeTruthy();
  });
});

describe('Content → Redirects (P5.6.4)', () => {
  it('lists, adds and deletes them', async () => {
    const api = fakeApi({
      createRedirect: ({ body }) =>
        body.to === 'nope'
          ? Promise.reject(
              problem(422, {
                code: 'validation_error',
                errors: [{ path: 'to', code: 'invalid_to', message: 'Must be a path.' }],
              }),
            )
          : Promise.resolve({ ...body, id: IDS.redirect, kind: 'manual', createdAt: '' } as never),
      deleteRedirect: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(`${CONTENT}/redirects`, api);
    const table = await screen.findByRole('table', { name: 'Redirects' });
    expect(within(table).getByText('By itself')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add redirect' }));
    expect(await screen.findAllByText('Enter an address.')).toHaveLength(2);
    await user.type(screen.getByRole('textbox', { name: 'Old address' }), '/old');
    const to = screen.getByRole('textbox', { name: 'New address' });
    await user.type(to, 'nope');
    await user.click(screen.getByRole('button', { name: 'Add redirect' }));
    expect(await screen.findByText('Must be a path.')).toBeTruthy();
    await user.clear(to);
    await user.type(to, '/new');
    await user.click(screen.getByRole('button', { name: 'Add redirect' }));
    expect(await screen.findByText('Redirect added')).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Delete the redirect from /products/old-lamp' }),
    );
    await waitFor(() => {
      expect(api.deleteRedirect).toHaveBeenCalledWith({
        params: { storeId: IDS.store, redirectId: IDS.redirect },
      });
    });
  });

  it('imports a file, and names the rows it left out', async () => {
    const api = fakeApi({
      importRedirects: () =>
        Promise.resolve({
          created: 2,
          updated: 0,
          problems: [{ line: 3, code: 'invalid_from', message: 'Not a path.' }],
        }),
    });
    const { user } = renderAdmin(`${CONTENT}/redirects`, api);
    const csv = '/a,/b\n/c,/d\nx,/e\n';
    await user.upload(
      await screen.findByLabelText('CSV file'),
      new File([csv], 'redirects.csv', { type: 'text/csv' }),
    );
    expect(await screen.findByText('2 redirects added, none changed')).toBeTruthy();
    expect(screen.getByText('Line 3: Not a path.')).toBeTruthy();
    expect(api.importRedirects).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: { csv },
    });
  });
});
