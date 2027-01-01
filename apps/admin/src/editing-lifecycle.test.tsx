// The editor's undo and redo, publishing, history, preview links, discarding and presence (P5-WP4).
import { bridgeMessage, type PreviewMessage } from '@sb/contracts/editor-bridge';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DRAFT_THEME_INSTANCE,
  type FakeApi,
  fakeApi,
  IDS,
  me,
  NO_CHANGES,
  problem,
  storeOfMe,
  THEME_INSTANCE,
  THEME_REVISIONS,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const EDITOR = `/stores/${IDS.store}/editor/${IDS.themeInstance}`;
const STORE = 'http://northwind.stores.localhost:3000';
const PARAMS = { storeId: IDS.store, themeId: IDS.themeInstance };
const CHANGED = { ...THEME_INSTANCE, hasUnpublishedChanges: true };

const postMessage = vi.fn();
const frameWindow = { postMessage };

beforeEach(() => {
  postMessage.mockClear();
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(
    // The bridge needs nothing else of the frame's window.
    frameWindow as unknown as Window,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

function fromPreview(message: PreviewMessage): void {
  const event = new MessageEvent('message', { data: bridgeMessage(message), origin: STORE });
  Object.defineProperty(event, 'source', { value: frameWindow });
  act(() => {
    window.dispatchEvent(event);
  });
}

async function openEditor(api: FakeApi = fakeApi()) {
  const rendered = renderAdmin(EDITOR, api);
  await screen.findByTitle('Preview of the store');
  fromPreview({ type: 'ready', path: '/', template: 'index' });
  const home = await screen.findByRole('region', { name: 'Home page' });
  await within(home).findByRole('button', { name: 'Hero' });
  return rendered;
}

type User = Awaited<ReturnType<typeof openEditor>>['user'];

async function choose(user: User, opener: string, item: string): Promise<void> {
  await user.click(await screen.findByRole('button', { name: opener }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

/** Whether the structure shows the text section, which starts hidden, as hidden. */
const textHidden = () =>
  within(screen.getByRole('region', { name: 'Home page' })).queryByRole('button', {
    name: /^Rich text\s*Hidden$/,
  }) !== null;

const showText = (user: User) => choose(user, 'Actions for Rich text', 'Show');
const button = (name: string) => screen.getByRole('button', { name });

describe('undo, redo and saving (P5.4.1)', () => {
  it('undoes and redoes by button, saves each step, and says so', async () => {
    const { user, api } = await openEditor();
    expect(button('Undo').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Saved')).toBeTruthy();
    await showText(user);
    expect(textHidden()).toBe(false);

    await user.click(button('Undo'));
    expect(textHidden()).toBe(true);
    expect(screen.getByText('Change undone')).toBeTruthy();
    expect(button('Undo').getAttribute('aria-disabled')).toBe('true');
    await user.click(button('Redo'));
    expect(textHidden()).toBe(false);
    expect(screen.getByText('Change made again')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('Saved')).toBeTruthy();
    });
    const last = vi.mocked(api.patchThemeTemplate).mock.lastCall?.[0];
    expect(last?.params.key).toBe('index');
  });

  it('undoes by key, but leaves the keys to text being typed', async () => {
    const { user } = await openEditor();
    await showText(user);
    await user.keyboard('{Control>}z{/Control}');
    expect(textHidden()).toBe(true);
    await user.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}');
    expect(textHidden()).toBe(false);
    await user.keyboard('{Control>}z{/Control}');
    await user.keyboard('{Control>}y{/Control}');
    expect(textHidden()).toBe(false);

    const accent = await screen.findByLabelText('Accent');
    accent.focus();
    await user.keyboard('{Control>}z{/Control}');
    expect(textHidden()).toBe(false);
  });

  it('shows the page of what it undoes', async () => {
    const { user } = await openEditor();
    await showText(user);
    fromPreview({ type: 'ready', path: '/products/desk', template: 'product' });
    await screen.findByRole('region', { name: 'Product' });
    await user.click(button('Undo'));
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'navigate', path: '/' }),
      STORE,
    );
  });

  it('says while something is not saved', async () => {
    const api = fakeApi();
    vi.mocked(api.patchThemeTemplate).mockRejectedValueOnce(
      problem(503, { code: 'provider_unavailable' }),
    );
    const { user } = await openEditor(api);
    await showText(user);
    expect(await screen.findByText('Not saved')).toBeTruthy();
    // What is not there cannot be published.
    await user.click(button('Publish'));
    expect(await screen.findByText('Some changes are not saved yet')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await user.click(button('Try again'));
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('discards the unpublished changes, and starts anew', async () => {
    const api = fakeApi({ discardThemeChanges: () => Promise.resolve(THEME_INSTANCE) });
    const { user } = await openEditor(api);
    await showText(user);
    await waitFor(() => {
      expect(screen.getByText('Saved')).toBeTruthy();
    });
    vi.mocked(api.getThemeTemplate).mockClear();
    await choose(user, 'More actions', 'Discard changes');
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/Base becomes what shoppers see now/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Discard changes' }));

    expect(await screen.findByText('Changes discarded')).toBeTruthy();
    expect(api.discardThemeChanges).toHaveBeenCalledWith({ params: PARAMS });
    // Read again, and nothing left to undo or publish.
    await waitFor(() => {
      expect(api.getThemeTemplate).toHaveBeenCalled();
    });
    expect(button('Undo').getAttribute('aria-disabled')).toBe('true');
    expect(button('Publish')).toHaveProperty('disabled', true);
  });

  it('has nothing to discard or publish without changes', async () => {
    const { user } = await openEditor();
    expect(button('Publish')).toHaveProperty('disabled', true);
    await user.click(button('More actions'));
    const item = await screen.findByRole('menuitem', { name: 'Discard changes' });
    expect(item.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('publishing (P5.4.2)', () => {
  it('says what changes, then publishes', async () => {
    const api = fakeApi({
      publishTheme: () => Promise.resolve(THEME_INSTANCE),
      getThemeChanges: () =>
        Promise.resolve({
          ...NO_CHANGES,
          settings: ['colorAccent', 'gone'],
          templates: [
            {
              key: 'index',
              added: [{ id: 'a', type: 'hero', name: 'Winter' }],
              removed: [{ id: 'b', type: 'rich-text', name: null }],
              changed: [
                { id: 'c', type: 'hero', name: null },
                { id: 'd', type: 'unknown', name: null },
              ],
              reordered: true,
            },
          ],
        }),
    });
    const { user } = await openEditor(api);
    await showText(user);
    await waitFor(() => {
      expect(button('Publish')).toHaveProperty('disabled', false);
    });
    await user.click(button('Publish'));
    const dialog = await screen.findByRole('alertdialog', { name: 'Publish your changes?' });
    const changes = await within(dialog).findByRole('list', { name: 'What changes' });
    expect(changes.textContent).toContain('Theme settingsAccent and gone');
    expect(changes.textContent).toContain('Home pageAdded: Winter');
    expect(changes.textContent).toContain('Removed: Rich text');
    expect(changes.textContent).toContain('Changed: Hero and unknown');
    expect(changes.textContent).toContain('The sections are in another order');
    // Everything was saved before the API was asked.
    expect(vi.mocked(api.patchThemeTemplate).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(api.getThemeChanges).mock.invocationCallOrder[0] ?? 0,
    );

    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Changes published')).toBeTruthy();
    expect(api.publishTheme).toHaveBeenCalledWith({ params: PARAMS });
    expect(button('Publish')).toHaveProperty('disabled', true);
    // The history goes on: what was published can still be undone.
    expect(button('Undo').getAttribute('aria-disabled')).toBe('false');
  });

  it('is kept from it while something is invalid, and leads there', async () => {
    const message = 'Is too big. (maximum 100)';
    const api = fakeApi({
      getTheme: () => Promise.resolve(CHANGED),
      getThemeChanges: () =>
        Promise.resolve({
          ...NO_CHANGES,
          problems: [
            { path: 'settings.radius', code: 'too_big', message },
            {
              path: 'templates.index.sections.main.blocks.one.settings.height',
              code: 'too_big',
              message,
            },
            { path: 'templates.product.order[0]', code: 'unknown_in_order', message: 'No.' },
          ],
        }),
    });
    const { user } = await openEditor(api);
    await user.click(button('Publish'));
    const dialog = await screen.findByRole('alertdialog');
    const problems = await within(dialog).findByRole('list', {
      name: 'This theme cannot be published yet',
    });
    expect(within(problems).getAllByRole('listitem')).toHaveLength(3);
    expect(within(dialog).getByRole('button', { name: 'Publish' })).toHaveProperty(
      'disabled',
      true,
    );
    const [, block] = within(problems).getAllByRole('button', { name: 'Show' });
    await user.click(block ?? problems);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByText('Block in Hero')).toBeTruthy();
  });

  it('is not offered to who may only edit', async () => {
    const permissions = ['store:read', 'themes:read', 'themes:write'] as const;
    const editor = me({ stores: [storeOfMe({ permissions: [...permissions] })] });
    await openEditor(fakeApi({ getMe: () => Promise.resolve(editor) }));
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(button('Undo')).toBeTruthy();
  });
});

describe('the history (P5.4.3)', () => {
  it('lists what was published and replaced, and restores one', async () => {
    const api = fakeApi({ restoreThemeRevision: () => Promise.resolve(CHANGED) });
    const { user } = await openEditor(api);
    await choose(user, 'More actions', 'History');
    const list = await screen.findByRole('list', { name: 'History of Base' });
    const entries = within(list)
      .getAllByRole('listitem')
      .map(({ textContent }) => textContent);
    expect(entries).toHaveLength(3);
    expect(entries[0]).toContain('kept when Sam Reed restored another version');
    expect(entries[1]).toContain('Live now');
    expect(entries[1]).toContain('Published by Ada Lovelace');
    expect(entries[2]).toContain('Published');

    const restore = within(list).getAllByRole('button', { name: /^Restore the version of/ });
    await user.click(restore[2] ?? list);
    expect(await screen.findByText('Version restored')).toBeTruthy();
    expect(api.restoreThemeRevision).toHaveBeenCalledWith({
      params: { ...PARAMS, revisionId: THEME_REVISIONS[2]?.id },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => {
      expect(button('Publish')).toHaveProperty('disabled', false);
    });
  });

  it('shows older ones when asked', async () => {
    const api = fakeApi({
      listThemeRevisions: ({ query }) =>
        Promise.resolve({
          data:
            query?.cursor === undefined ? THEME_REVISIONS.slice(0, 1) : THEME_REVISIONS.slice(1),
          page: { nextCursor: query?.cursor === undefined ? 'more' : null, hasMore: false },
        }),
    });
    const { user } = await openEditor(api);
    await choose(user, 'More actions', 'History');
    await user.click(await screen.findByRole('button', { name: 'Show older versions' }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /^Restore the/ })).toHaveLength(3);
    });
    expect(screen.queryByRole('button', { name: 'Show older versions' })).toBeNull();
  });
});

describe('preview links (P5.4.5)', () => {
  it('makes a link, shows it once to copy, and revokes one', async () => {
    const link = {
      id: 'pvl_01h455vb4pex5vsknk084sn01b',
      createdAt: '2026-12-04T09:00:00.000Z',
      expiresAt: '2026-12-05T09:00:00.000Z',
    };
    const api = fakeApi({
      createPreviewLink: () => Promise.resolve({ link, token: 'a'.repeat(43) }),
      revokePreviewLink: () => Promise.resolve(undefined),
    });
    const { user } = await openEditor(api);
    await choose(user, 'More actions', 'Share a preview');
    const dialog = await screen.findByRole('dialog', { name: 'Share a preview of Base' });
    await user.click(within(dialog).getByRole('combobox', { name: 'The link works for' }));
    await user.click(await screen.findByRole('option', { name: '1 day' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create link' }));
    expect(api.createPreviewLink).toHaveBeenCalledWith({
      params: PARAMS,
      body: { expiresInDays: 1 },
    });
    const field = await within(dialog).findByLabelText<HTMLInputElement>('New link');
    expect(field.value).toBe(`${STORE}/?preview=${'a'.repeat(43)}`);
    await user.click(within(dialog).getByRole('button', { name: 'Copy' }));
    expect(await screen.findByText('Link copied')).toBeTruthy();
    expect(await navigator.clipboard.readText()).toBe(field.value);

    await user.click(within(dialog).getByRole('button', { name: /^Revoke the link created/ }));
    expect(await screen.findByText('Link revoked')).toBeTruthy();
    expect(api.revokePreviewLink).toHaveBeenCalledOnce();
  });

  it('says when there are too many', async () => {
    const api = fakeApi({
      createPreviewLink: () =>
        Promise.reject(problem(409, { code: 'conflict', meta: { reason: 'too_many_links' } })),
    });
    const { user } = await openEditor(api);
    await choose(user, 'More actions', 'Share a preview');
    await user.click(await screen.findByRole('button', { name: 'Create link' }));
    expect(await screen.findByText(/as many links as it can have/)).toBeTruthy();
  });

  it('opens the page of the preview in a tab of its own', async () => {
    await openEditor();
    const open = screen.getByRole('link', { name: 'Open the preview in a new tab' });
    expect(open.getAttribute('href')).toBe(`${STORE}/?preview=v1.test.token.mac`);
    fromPreview({ type: 'ready', path: '/products/desk', template: 'product' });
    expect(open.getAttribute('href')).toBe(`${STORE}/products/desk?preview=v1.test.token.mac`);
  });
});

describe('presence (P5.4.6)', () => {
  it('says who else has the theme open', async () => {
    const api = fakeApi({
      announceThemePresence: () =>
        Promise.resolve({ others: [{ name: 'Sam Reed' }, { name: 'Lee Park' }] }),
    });
    await openEditor(api);
    expect(
      await screen.findByText(/^Sam Reed and Lee Park also have this theme open\./),
    ).toBeTruthy();
  });
});

describe('the theme library (P5.4.4)', () => {
  const THEMES = `/stores/${IDS.store}/online-store/themes`;
  const DRAFT = { storeId: IDS.store, themeId: IDS.draftThemeInstance };
  const WINTER = 'Actions for Base (winter)';

  async function openLibrary(overrides: Parameters<typeof fakeApi>[0] = {}) {
    const rendered = renderAdmin(THEMES, fakeApi(overrides));
    await screen.findByRole('region', { name: 'Theme library' });
    return rendered;
  }

  it('adds a theme from the catalog', async () => {
    const { user, api } = await openLibrary({
      installTheme: () => Promise.resolve(DRAFT_THEME_INSTANCE),
    });
    await user.click(screen.getByRole('link', { name: 'Add theme' }));
    await user.click(await screen.findByRole('button', { name: 'Add Base' }));
    expect(await screen.findByText('Base (winter) is in your theme library')).toBeTruthy();
    expect(api.installTheme).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: { themeId: IDS.theme },
    });
    // Back in the library.
    expect(await screen.findByRole('heading', { name: 'Theme library' })).toBeTruthy();
  });

  it('publishes another theme, naming the one it replaces', async () => {
    const { user, api } = await openLibrary({
      getThemeChanges: () =>
        Promise.resolve({ ...NO_CHANGES, replaces: { id: IDS.themeInstance, name: 'Base' } }),
      publishTheme: () => Promise.resolve({ ...DRAFT_THEME_INSTANCE, role: 'published' }),
    });
    await choose(user, WINTER, 'Publish');
    const dialog = await screen.findByRole('alertdialog', { name: 'Publish Base (winter)?' });
    expect(await within(dialog).findByText(/instead of Base, which stays/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Base (winter) is published')).toBeTruthy();
    expect(api.publishTheme).toHaveBeenCalledWith({ params: DRAFT });
  });

  it('updates a theme to its next major version as a draft (THM-015)', async () => {
    const old = { ...DRAFT_THEME_INSTANCE, update: { major: 2, version: '2.0.0' } };
    let fails = true;
    const { user, api } = await openLibrary({
      listThemes: () =>
        Promise.resolve({
          data: [THEME_INSTANCE, old],
          page: { nextCursor: null, hasMore: false },
        }),
      prepareThemeUpdate: ({ body }) =>
        fails
          ? Promise.reject(problem(409, { meta: { reason: 'theme_update_failed' } }))
          : Promise.resolve({ ...DRAFT_THEME_INSTANCE, name: body.name }),
    });
    const button = screen.getByRole('button', { name: 'Update Base (winter) to 2.0.0' });
    await user.click(button);
    expect(await screen.findByText(/Your design does not fit the new version/)).toBeTruthy();
    fails = false;
    await user.click(button);
    expect(await screen.findByText('Base (winter) 2.0.0 is in your theme library')).toBeTruthy();
    expect(api.prepareThemeUpdate).toHaveBeenLastCalledWith({
      params: DRAFT,
      body: { name: 'Base (winter) 2.0.0' },
    });
  });

  it('duplicates, renames and deletes', async () => {
    const { user, api } = await openLibrary({
      duplicateTheme: ({ body }) => Promise.resolve({ ...DRAFT_THEME_INSTANCE, name: body.name }),
      updateTheme: ({ body }) => Promise.resolve({ ...DRAFT_THEME_INSTANCE, name: body.name }),
      deleteTheme: () => Promise.resolve(undefined),
    });
    await choose(user, 'Actions for Base', 'Duplicate');
    expect(await screen.findByText('Copy of Base is in your theme library')).toBeTruthy();

    await choose(user, WINTER, 'Rename');
    const name = await screen.findByLabelText('Name');
    await user.clear(name);
    await user.type(name, ' Holidays ');
    await user.click(button('Rename'));
    await waitFor(() => {
      expect(api.updateTheme).toHaveBeenCalledWith({
        params: DRAFT,
        expectedVersion: 2,
        body: { name: 'Holidays' },
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    await choose(user, WINTER, 'Delete');
    await user.click(await screen.findByRole('button', { name: 'Delete theme' }));
    expect(await screen.findByText('Base (winter) deleted')).toBeTruthy();
    expect(api.deleteTheme).toHaveBeenCalledWith({ params: DRAFT, expectedVersion: 2 });
  });

  it('never deletes or publishes the published one, and says when the plan is full', async () => {
    const { user } = await openLibrary({
      duplicateTheme: () => Promise.reject(problem(403, { code: 'plan_limit_exceeded' })),
    });
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Actions for Base' }), {
      key: 'Enter',
    });
    await screen.findByRole('menuitem', { name: 'Rename' });
    expect(screen.queryByRole('menuitem', { name: /Delete|Publish/ })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    expect(await screen.findByText(/no room for another theme/)).toBeTruthy();
  });

  it('is only a list to who may only read', async () => {
    const reader = me({ stores: [storeOfMe({ permissions: ['store:read', 'themes:read'] })] });
    await openLibrary({ getMe: () => Promise.resolve(reader) });
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add theme' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Customize Base (winter)' })).toBeTruthy();
  });
});
