import {
  bridgeMessage,
  type PreviewMessage,
  type PreviewTarget,
  readEditorMessage,
} from '@sb/contracts/editor-bridge';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type FakeApi, fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const EDITOR = `/stores/${IDS.store}/editor/${IDS.themeInstance}`;
const STORE = 'http://northwind.stores.localhost:3000';

/** What the editor sent into the frame, and to which origin. */
let sent: { readonly message: unknown; readonly origin: unknown }[] = [];
const frameWindow = {
  postMessage: (data: unknown, origin: unknown) => {
    sent.push({ message: readEditorMessage(data), origin });
  },
};

beforeEach(() => {
  sent = [];
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(
    // The bridge needs nothing else of the frame's window.
    frameWindow as unknown as Window,
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const frame = () => screen.findByTitle<HTMLIFrameElement>('Preview of the store');

function fromPreview(
  message: PreviewMessage,
  { origin = STORE, source = frameWindow }: { origin?: string; source?: object } = {},
): void {
  const event = new MessageEvent('message', { data: bridgeMessage(message), origin });
  Object.defineProperty(event, 'source', { value: source });
  act(() => {
    window.dispatchEvent(event);
  });
}

const target = (template: string, sectionId: string, blockId: string | null = null) =>
  ({ template, sectionId, blockId }) satisfies PreviewTarget;

/** The rows of a part of the structure, without the buttons that change them. */
const rowsOf = (group: HTMLElement) =>
  within(group)
    .getAllByRole('button')
    .filter((button) => button.hasAttribute('aria-keyshortcuts'))
    .map(({ textContent }) => textContent);

const current = () =>
  screen
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-current') === 'true')
    .map(({ textContent }) => textContent);

describe('the visual editor (P5-WP1)', () => {
  it('shows the store in draft mode, and the page’s sections and blocks by name', async () => {
    const { api } = renderAdmin(EDITOR);

    expect((await frame()).src).toBe(`${STORE}/?preview=v1.test.token.mac`);
    expect(api.createThemePreviewSession).toHaveBeenCalledWith(
      { params: { storeId: IDS.store, themeId: IDS.themeInstance } },
      expect.anything(),
    );
    const home = await screen.findByRole('region', { name: 'Home page' });
    await within(home).findByRole('button', { name: 'Hero' });
    expect(rowsOf(home)).toEqual(['Hero', 'Slide', 'SlideHidden', 'Rich textHidden']);
    const header = screen.getByRole('region', { name: 'Header' });
    expect(within(header).getByRole('button', { name: 'Site header' })).toBeTruthy();
    // It has the window to itself.
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).toBeNull();
  });

  it('outlines in the preview what is selected in the tree', async () => {
    const { user } = renderAdmin(EDITOR);
    await frame();
    fromPreview({ type: 'ready', path: '/', template: 'index' });
    const home = await screen.findByRole('region', { name: 'Home page' });
    await user.click(await within(home).findByRole('button', { name: 'Hero' }));

    expect(sent.at(-1)).toEqual({
      message: {
        channel: 'sb-editor',
        version: 1,
        type: 'select',
        target: target('index', 'main'),
      },
      origin: STORE,
    });
    expect(current()).toEqual(['Hero']);
    const inspector = screen.getByRole('complementary', { name: 'Inspector' });
    expect(within(inspector).getByRole('heading', { name: 'Hero' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Theme settings' }));
    expect(sent.at(-1)?.message).toMatchObject({ type: 'select', target: null });
  });

  it('selects in the tree what is clicked in the preview', async () => {
    renderAdmin(EDITOR);
    await frame();
    fromPreview({ type: 'ready', path: '/', template: 'index' });
    await screen.findByRole('button', { name: 'Hero' });
    fromPreview({ type: 'selected', target: target('index', 'main', 'one') });

    expect(current()).toEqual(['Slide']);
    expect(screen.getByText('Block in Hero')).toBeTruthy();
    // A section of another group with the same identifier is another one.
    fromPreview({ type: 'selected', target: target('group.footer', 'main') });
    expect(current()).toEqual(['Footer']);
  });

  it('follows the preview to another page, and selects there again after each load', async () => {
    renderAdmin(EDITOR);
    await frame();
    fromPreview({ type: 'ready', path: '/', template: 'index' });
    fromPreview({ type: 'selected', target: target('group.header', 'main') });
    fromPreview({ type: 'ready', path: '/products/desk', template: 'product' });

    const product = await screen.findByRole('region', { name: 'Product' });
    expect(await within(product).findByRole('button', { name: 'Rich text' })).toBeTruthy();
    expect(sent.at(-1)?.message).toMatchObject({ target: target('group.header', 'main') });

    fromPreview({ type: 'selected', target: target('product', 'text') });
    fromPreview({ type: 'navigated', path: '/', template: 'index' });
    await screen.findByRole('region', { name: 'Home page' });
    expect(current()).toEqual(['Theme settings']);
  });

  it('takes messages only from the frame, at the store’s origin', async () => {
    renderAdmin(EDITOR);
    await frame();
    await screen.findByRole('button', { name: 'Hero' });
    const message: PreviewMessage = { type: 'selected', target: target('index', 'main') };
    fromPreview(message, { origin: 'https://evil.example.com' });
    fromPreview(message, { source: {} });
    expect(current()).toEqual(['Theme settings']);
  });

  it('says when the frame shows no page of the preview, and starts it again', async () => {
    const { api } = renderAdmin(EDITOR);
    const first = await frame();
    vi.useFakeTimers();
    // A page that greets, before or after it has loaded, is one.
    fromPreview({ type: 'ready', path: '/', template: 'index' });
    fireEvent.load(first);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.queryByText('The preview cannot show this page')).toBeNull();
    fireEvent.load(first);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    vi.useRealTimers();
    expect(screen.getByText('The preview cannot show this page')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Back to the home page' }));
    await waitFor(() => {
      expect(api.createThemePreviewSession).toHaveBeenCalledTimes(2);
    });
    expect(await frame()).not.toBe(first);
  });

  it('applies a style preset as one change, shown at once, that one undo takes back', async () => {
    const patches: unknown[] = [];
    const { user } = renderAdmin(
      EDITOR,
      fakeApi({
        patchThemeSettings: ({ body }) => {
          patches.push(body.patch);
          return Promise.resolve({ settings: {}, version: 5 + patches.length });
        },
      }),
    );
    await frame();
    fromPreview({ type: 'ready', path: '/', template: 'index' });
    const presets = within(await screen.findByRole('group', { name: 'Style preset' }));
    await user.click(presets.getByRole('button', { name: 'Midnight' }));

    expect(sent.map(({ message }) => message)).toContainEqual(
      expect.objectContaining({ type: 'set-theme-vars', settings: { colorAccent: '#fbbf24' } }),
    );
    await waitFor(() => {
      expect(patches).toHaveLength(1);
    });
    // The store has the preset's corner radius already.
    expect(patches[0]).toEqual([{ op: 'add', path: '/colorAccent', value: '#fbbf24' }]);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByLabelText<HTMLInputElement>('Accent').value).toBe('#1d4ed8');
    expect(screen.getByRole('button', { name: 'Undo' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('has the widths of a tablet and a phone, a zoom and a refresh', async () => {
    const { user } = renderAdmin(EDITOR);
    const preview = await frame();
    await user.click(screen.getByRole('button', { name: 'Refresh the preview' }));
    expect(sent).toEqual([]);
    fromPreview({ type: 'ready', path: '/', template: 'index' });
    await user.click(screen.getByRole('button', { name: 'Tablet' }));
    expect(preview.style.width).toBe('768px');
    await user.click(screen.getByRole('button', { name: 'Mobile' }));
    expect(preview.style.width).toBe('375px');
    expect(screen.getByRole('button', { name: 'Mobile' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await user.click(screen.getByRole('combobox', { name: 'Zoom' }));
    await user.click(await screen.findByRole('option', { name: '50%' }));
    expect(preview.style.transform).toBe('scale(0.5)');
    await user.click(screen.getByRole('button', { name: 'Refresh the preview' }));
    expect(sent.at(-1)?.message).toMatchObject({ type: 'refresh' });
  });

  it('opens the side panes over the preview on a narrow screen, one at a time', async () => {
    const { user } = renderAdmin(EDITOR);
    await frame();
    const structure = screen.getByRole('button', { name: 'Structure' });
    const inspector = screen.getByRole('button', { name: 'Inspector' });
    await user.click(structure);
    expect(structure.getAttribute('aria-expanded')).toBe('true');
    await user.click(inspector);
    expect(structure.getAttribute('aria-expanded')).toBe('false');
    expect(inspector.getAttribute('aria-expanded')).toBe('true');
  });

  it('opens from the themes screen, and leads back', async () => {
    const { user, router } = renderAdmin(`/stores/${IDS.store}/online-store/themes`);
    await user.click(await screen.findByRole('link', { name: 'Customize' }));
    await frame();
    expect(router.state.location.pathname).toBe(EDITOR);
    await user.click(screen.getByRole('link', { name: 'Exit the editor' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Themes' })).toBeTruthy();
  });

  it('is not there for a store or theme one cannot open, nor without the permission', async () => {
    renderAdmin(
      EDITOR,
      fakeApi({ getTheme: () => Promise.reject(problem(404, { code: 'not_found' })) }),
    );
    expect(await screen.findByRole('button', { name: /Try again/ })).toBeTruthy();
  });

  it('asks for the permission to read themes', async () => {
    const reader = me({ stores: [storeOfMe({ permissions: ['store:read'] })] });
    const { api } = renderAdmin(EDITOR, fakeApi({ getMe: () => Promise.resolve(reader) }));
    await waitFor(() => {
      expect(screen.queryByText('Loading the editor…')).toBeNull();
      expect(document.querySelector('h1, h2')).not.toBeNull();
    });
    expect(api.createThemePreviewSession).not.toHaveBeenCalled();
  });
});

describe('editing the structure (P5-WP2)', () => {
  const OPENED: PreviewMessage = { type: 'ready', path: '/', template: 'index' };

  async function openEditor(api = fakeApi()) {
    const rendered = renderAdmin(EDITOR, api);
    await frame();
    fromPreview(OPENED);
    const home = await screen.findByRole('region', { name: 'Home page' });
    await within(home).findByRole('button', { name: 'Hero' });
    return { ...rendered, home };
  }

  type Opened = Awaited<ReturnType<typeof openEditor>>;

  async function choose(
    { user }: Pick<Opened, 'user'>,
    opener: string,
    item: string | RegExp,
  ): Promise<void> {
    await user.click(screen.getByRole('button', { name: opener }));
    await user.click(await screen.findByRole('menuitem', { name: item }));
  }

  const announced = () => {
    const structure = screen.getByRole('navigation', { name: 'Structure' });
    return within(structure).getByRole('status').textContent;
  };
  const patches = (api: Opened['api']) =>
    vi.mocked(api.patchThemeTemplate).mock.calls.map(([{ params, expectedVersion, body }]) => ({
      key: params.key,
      expectedVersion,
      patch: body.patch,
    }));
  const lastSent = () => sent.map(({ message }) => message).at(-1);

  it('adds a section from the catalog, saves it, and renders the preview again', async () => {
    const opened = await openEditor();
    const { api, home } = opened;
    await choose(opened, 'Add section to Home page', 'Slideshow');

    expect(rowsOf(home)).toEqual([
      'Hero',
      'Slide',
      'SlideHidden',
      'Rich textHidden',
      'Hero',
      'Slide',
    ]);
    const row = within(home).getAllByRole('button', { name: 'Hero' })[1];
    await waitFor(() => {
      expect(document.activeElement).toBe(row);
    });
    expect(row?.getAttribute('aria-current')).toBe('true');
    expect(announced()).toBe('Hero added, 3 of 3');
    await waitFor(() => {
      expect(lastSent()).toMatchObject({ type: 'refresh' });
    });
    const [saved] = patches(api);
    expect(saved).toMatchObject({ key: 'index', expectedVersion: 1 });
    expect(saved?.patch[0]).toMatchObject({ value: { type: 'hero', settings: { height: 70 } } });
  });

  it('says why a section or block cannot be added, where it can be read', async () => {
    const opened = await openEditor();
    const { user, api } = opened;
    await user.click(screen.getByRole('button', { name: 'Add section to Header' }));
    const header = await screen.findByRole('menuitem', { name: /Site header/ });
    expect(header.getAttribute('aria-disabled')).toBe('true');
    expect(header.textContent).toContain('There can be only one');
    await user.click(header);
    await user.keyboard('{Escape}');

    await choose(opened, 'Add block to Hero', 'Slide');
    await user.click(screen.getByRole('button', { name: 'Add block to Hero' }));
    const slide = await screen.findByRole('menuitem', { name: /Slide/ });
    expect(slide.textContent).toContain('This section has at most 3 blocks');
    await waitFor(() => {
      expect(patches(api).map(({ key }) => key)).toEqual(['index']);
    });
  });

  it('moves by key and by menu, keeps focus, and says where the element is', async () => {
    const opened = await openEditor();
    const { user, home, api } = opened;
    const hero = within(home).getByRole('button', { name: 'Hero' });
    hero.focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(rowsOf(home)).toEqual(['Rich textHidden', 'Hero', 'Slide', 'SlideHidden']);
    expect(document.activeElement?.textContent).toBe('Hero');
    expect(announced()).toBe('Hero moved, now 2 of 2');
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(announced()).toBe('Hero is last already');

    await choose(opened, 'Actions for Hero', /Move up/);
    expect(rowsOf(home)[0]).toBe('Hero');
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Hero');
    });
    await waitFor(() => {
      expect(patches(api)).toEqual([
        {
          key: 'index',
          expectedVersion: 1,
          patch: [{ op: 'move', from: '/order/0', path: '/order/1' }],
        },
        {
          key: 'index',
          expectedVersion: 2,
          patch: [{ op: 'move', from: '/order/1', path: '/order/0' }],
        },
      ]);
    });
  });

  it('duplicates, hides, shows and renames', async () => {
    const opened = await openEditor();
    const { user, home } = opened;
    await choose(opened, 'Actions for Rich text', 'Show');
    expect(announced()).toBe('Rich text shown');
    await choose(opened, 'Actions for Rich text', 'Hide');
    expect(rowsOf(home).at(-1)).toBe('Rich textHidden');

    await choose(opened, 'Actions for Rich text', 'Rename');
    const dialog = await screen.findByRole('dialog', { name: 'Rename Rich text' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'About us{Enter}');
    expect(rowsOf(home).at(-1)).toBe('About usHidden');
    expect(announced()).toBe('Now called About us');
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('About usHidden');
    });
    await user.keyboard('{Enter}');
    expect(screen.getByText('Kind: Rich text')).toBeTruthy();

    await choose(opened, 'Actions for About us', 'Duplicate');
    expect(rowsOf(home).slice(-2)).toEqual(['About usHidden', 'About usHidden']);
    expect(announced()).toBe('About us duplicated, the copy is 3 of 3');
  });

  it('removes once confirmed, and moves focus to what is left', async () => {
    const opened = await openEditor();
    const { user, home } = opened;
    await user.click(within(home).getByRole('button', { name: 'Hero' }));
    await choose(opened, 'Actions for Hero', 'Remove');
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Hero?' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(rowsOf(home)).toHaveLength(4);
    await choose(opened, 'Actions for Hero', 'Remove');
    await user.click(await screen.findByRole('button', { name: 'Remove' }));

    expect(rowsOf(home)).toEqual(['Rich textHidden']);
    expect(announced()).toBe('Hero removed');
    expect(current()).toEqual(['Theme settings']);
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Rich textHidden');
    });
    await choose(opened, 'Actions for Rich text', 'Remove');
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(within(home).getByText('No sections')).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Add section to Home page');
    });
  });

  it('keeps what could not be saved, and saves it when tried again', async () => {
    const api = fakeApi();
    vi.mocked(api.patchThemeTemplate).mockRejectedValueOnce(
      problem(503, { code: 'provider_unavailable' }),
    );
    const opened = await openEditor(api);
    const { user, home } = opened;
    await choose(opened, 'Actions for Rich text', 'Show');
    expect(await screen.findByText('Your changes to Home page are not saved')).toBeTruthy();
    expect(rowsOf(home).at(-1)).toBe('Rich text');

    // Leaving would lose them.
    await user.click(screen.getByRole('link', { name: 'Exit the editor' }));
    await user.click(await screen.findByRole('button', { name: /^(Stay|Keep editing)/ }));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(screen.queryByText('Your changes to Home page are not saved')).toBeNull();
    });
    expect(patches(api)).toHaveLength(2);
  });

  it('saves its changes on top of someone else’s that they do not meet (P5.4.6)', async () => {
    const api = fakeApi();
    const opened = await openEditor(api);
    // Another window hides the hero.
    await api.patchThemeTemplate({
      params: { storeId: IDS.store, themeId: IDS.themeInstance, key: 'index' },
      expectedVersion: 1,
      body: { patch: [{ op: 'add', path: '/sections/main/disabled', value: true }] },
    });
    await choose(opened, 'Actions for Rich text', 'Show');
    expect(await screen.findByText('Home page was also changed by someone else')).toBeTruthy();
    expect(rowsOf(opened.home)).toEqual(['HeroHidden', 'Slide', 'SlideHidden', 'Rich text']);
    await waitFor(() => {
      expect(patches(api).at(-1)).toMatchObject({ expectedVersion: 2 });
    });
    expect(screen.queryByText('Home page was changed elsewhere')).toBeNull();
  });

  it('loads the saved version when someone else changed the same thing', async () => {
    const api = fakeApi();
    const opened = await openEditor(api);
    const { user, home } = opened;
    // Another window hides the hero, and names the text.
    await api.patchThemeTemplate({
      params: { storeId: IDS.store, themeId: IDS.themeInstance, key: 'index' },
      expectedVersion: 1,
      body: {
        patch: [
          { op: 'add', path: '/sections/main/disabled', value: true },
          { op: 'add', path: '/sections/intro/name', value: 'Theirs' },
        ],
      },
    });
    await choose(opened, 'Actions for Rich text', 'Rename');
    const rename = await screen.findByRole('dialog', { name: 'Rename Rich text' });
    await user.type(within(rename).getByLabelText('Name'), 'Ours');
    await user.click(within(rename).getByRole('button', { name: 'Rename' }));
    expect(await screen.findByText('Home page was changed elsewhere')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Load the saved version' }));
    await waitFor(() => {
      expect(rowsOf(home)).toEqual(['HeroHidden', 'Slide', 'SlideHidden', 'TheirsHidden']);
    });
    expect(screen.queryByText('Home page was changed elsewhere')).toBeNull();
    await choose(opened, 'Actions for Theirs', 'Show');
    await waitFor(() => {
      expect(patches(api).at(-1)).toMatchObject({ expectedVersion: 2 });
    });
  });

  it('shows the structure without a way to change it to someone who may only read', async () => {
    const reader = me({ stores: [storeOfMe({ permissions: ['store:read', 'themes:read'] })] });
    await openEditor(fakeApi({ getMe: () => Promise.resolve(reader) }));
    const structure = within(screen.getByRole('navigation', { name: 'Structure' }));
    expect(structure.queryByRole('button', { name: /^(Actions for|Add )/ })).toBeNull();
  });

  it('switches templates by opening a page of theirs, and lets one choose which', async () => {
    const api = fakeApi();
    const { user } = await openEditor(api);
    const switchTo = async (name: string) => {
      await user.click(screen.getByRole('combobox', { name: 'Template' }));
      await user.click(await screen.findByRole('option', { name }));
    };
    await switchTo('Product');
    await waitFor(() => {
      expect(lastSent()).toMatchObject({ type: 'navigate' });
    });
    const { path } = lastSent() as { path: string };
    expect(path).toMatch(/^\/products\/.+/);
    fromPreview({ type: 'ready', path, template: 'product' });
    expect(await screen.findByRole('region', { name: 'Product' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Choose the product to show' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose the product to show' });
    const options = await within(picker).findAllByRole('radio');
    await user.click(options[1] ?? picker);
    await user.click(within(picker).getByRole('button', { name: 'Show in the preview' }));
    const other = lastSent() as { path: string };
    expect(other.path).not.toBe(path);
    fromPreview({ type: 'ready', path: other.path, template: 'product' });

    // Back and forth, the page seen last is the one shown.
    await switchTo('Home page');
    expect(lastSent()).toMatchObject({ type: 'navigate', path: '/' });
    fromPreview(OPENED);
    await switchTo('Product');
    expect(lastSent()).toMatchObject({ type: 'navigate', path: other.path });
  });
});

describe('the inspector (P5-WP3)', () => {
  async function inspect(name?: string, api = fakeApi()) {
    const rendered = renderAdmin(EDITOR, api);
    await frame();
    fromPreview({ type: 'ready', path: '/', template: 'index' });
    const home = await screen.findByRole('region', { name: 'Home page' });
    const row = await within(home).findByRole('button', { name: 'Hero' });
    if (name !== undefined) {
      await rendered.user.click(
        name === 'Hero' ? row : within(home).getAllByRole('button', { name })[0]!,
      );
    }
    const pane = within(screen.getByRole('complementary', { name: 'Inspector' }));
    return { ...rendered, pane };
  }

  /** What the editor sent into the frame, of one kind, without the envelope. */
  const sentOf = (type: string) =>
    sent
      .map(({ message }) => message as Record<string, unknown>)
      .filter((message) => message.type === type);
  const settingsPatches = (api: FakeApi) =>
    vi.mocked(api.patchThemeSettings).mock.calls.map(([{ body }]) => body.patch);
  const templatePatches = (api: FakeApi) =>
    vi.mocked(api.patchThemeTemplate).mock.calls.map(([{ body }]) => body.patch);

  it('shows text in the preview at once, saves it once it pauses, then renders again', async () => {
    const { user, pane, api } = await inspect('Hero');
    await user.type(pane.getByRole('textbox', { name: 'Heading' }), 'Hey');

    expect(sentOf('patch')).toMatchObject(
      ['H', 'He', 'Hey'].map((value) => ({
        target: target('index', 'main'),
        setting: 'heading',
        format: 'text',
        value,
      })),
    );
    await waitFor(() => {
      expect(sentOf('refresh')).toHaveLength(1);
    });
    expect(templatePatches(api)).toEqual([
      [
        { op: 'add', path: '/sections/main/settings', value: { heading: 'H' } },
        { op: 'add', path: '/sections/main/settings/heading', value: 'Hey' },
      ],
    ]);
  });

  it('edits a block, and saves a choice without waiting', async () => {
    const { user, pane, api } = await inspect('Slide');
    await user.type(pane.getByRole('textbox', { name: 'Slide title' }), 'A');
    expect(sentOf('patch').at(-1)).toMatchObject({ target: target('index', 'main', 'one') });

    await user.click(screen.getAllByRole('button', { name: 'Hero' })[0]!);
    await user.click(pane.getByRole('combobox', { name: 'Color scheme' }));
    await user.click(await screen.findByRole('option', { name: 'inverse' }));
    expect(sentOf('patch').at(-1)).toMatchObject({ setting: 'colorScheme', value: 'inverse' });
    await waitFor(() => {
      expect(templatePatches(api).flat()).toContainEqual({
        op: 'add',
        path: '/sections/main/settings',
        value: { colorScheme: 'inverse' },
      });
    });
  });

  it('resets a setting to its default, which is then stored no more', async () => {
    const { user, pane, api } = await inspect('Hero');
    const reset = () => pane.queryByRole('button', { name: 'Reset to default: Color scheme' });
    expect(reset()).toBeNull();
    const scheme = pane.getByRole('combobox', { name: 'Color scheme' });
    await user.click(scheme);
    await user.click(await screen.findByRole('option', { name: 'inverse' }));
    await user.click(reset() ?? scheme);
    expect(reset()).toBeNull();
    expect(document.activeElement).toBe(scheme);
    await waitFor(() => {
      expect(templatePatches(api).flat().at(-1)).toEqual({
        op: 'remove',
        path: '/sections/main/settings/colorScheme',
      });
    });
    expect(sentOf('patch').at(-1)).toMatchObject({ value: 'default' });
  });

  it('keeps an invalid value in its field with the reason, and never saves it', async () => {
    const { user, pane, api } = await inspect('Hero');
    const columns = pane.getByRole<HTMLInputElement>('spinbutton', { name: 'Columns' });
    // Emptied to type another: the default stands meanwhile, and is not written over the field.
    await user.clear(columns);
    expect(columns.value).toBe('');
    await user.type(columns, '9');
    expect(pane.getByText('At most 4.')).toBeTruthy();
    expect(columns.getAttribute('aria-invalid')).toBe('true');
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });
    expect(templatePatches(api)).toEqual([]);

    await user.clear(columns);
    await user.type(columns, '3');
    expect(pane.queryByText('At most 4.')).toBeNull();
    await waitFor(() => {
      expect(templatePatches(api)).toEqual([
        [{ op: 'add', path: '/sections/main/settings', value: { columns: 3 } }],
      ]);
    });
    await user.clear(columns);
    await user.tab();
    expect(columns.value).toBe('2');
  });

  it('shows on its field what the API refused, and saves once it is put right', async () => {
    const api = fakeApi();
    vi.mocked(api.patchThemeTemplate).mockRejectedValueOnce(
      problem(422, {
        code: 'validation_error',
        errors: [
          {
            path: 'document.sections.main.settings.heading',
            code: 'too_long',
            message: 'Is too long.',
          },
        ],
      }),
    );
    const { user, pane } = await inspect('Hero', api);
    const heading = pane.getByRole('textbox', { name: 'Heading' });
    await user.type(heading, 'Hey');
    expect(await pane.findByText('Is too long.')).toBeTruthy();
    expect(screen.getByText('Your changes to Home page are not saved')).toBeTruthy();
    await user.type(heading, '{Backspace}');
    await waitFor(() => {
      expect(sentOf('refresh')).toHaveLength(1);
    });
    expect(pane.queryByText('Is too long.')).toBeNull();
    expect(screen.queryByText('Your changes to Home page are not saved')).toBeNull();
  });

  it('edits the theme’s own settings, with a warning for text that is hard to read', async () => {
    const { user, pane, api } = await inspect();
    expect(pane.getByRole('heading', { level: 2, name: 'Theme settings' })).toBeTruthy();
    const colors = await pane.findByRole('region', { name: 'Colors' });
    expect(within(colors).getByRole('heading', { level: 3 })).toBeTruthy();
    const accent = within(colors).getByRole('textbox', { name: 'Accent' });
    fireEvent.change(accent, { target: { value: '#ffff00' } });
    expect(sentOf('set-theme-vars')).toMatchObject([{ settings: { colorAccent: '#ffff00' } }]);
    const warnings = within(colors).getAllByText(/^Text may be hard to read/);
    expect(warnings.map(({ textContent }) => textContent)).toEqual([
      'Text may be hard to read: the contrast with Text on accent is 1 to 1, and should be at least 4.5 to 1.',
      'Text may be hard to read: the contrast with Accent is 1 to 1, and should be at least 4.5 to 1.',
    ]);
    expect(accent.getAttribute('aria-describedby')).toMatch(/-warnings$/);
    await waitFor(() => {
      expect(settingsPatches(api)).toEqual([
        [{ op: 'add', path: '/colorAccent', value: '#ffff00' }],
      ]);
      expect(sentOf('refresh')).toHaveLength(1);
    });
    await user.click(pane.getByRole('button', { name: 'Reset to default: Accent' }));
    expect(within(colors).queryByText(/^Text may be hard to read/)).toBeNull();
  });

  it('starts the preview anew when changes are given up', async () => {
    const api = fakeApi();
    vi.mocked(api.patchThemeSettings).mockRejectedValueOnce(
      problem(412, { code: 'version_conflict' }),
    );
    const { user, pane } = await inspect(undefined, api);
    const before = await frame();
    fireEvent.change(await pane.findByRole('textbox', { name: 'Accent' }), {
      target: { value: '#000000' },
    });
    expect(await screen.findByText('Theme settings was changed elsewhere')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Load the saved version' }));
    await waitFor(async () => {
      expect(await frame()).not.toBe(before);
    });
    expect(pane.getByRole<HTMLInputElement>('textbox', { name: 'Accent' }).value).toBe('#1d4ed8');
  });

  it('says which section the preview cannot show', async () => {
    const { pane } = await inspect('Hero');
    fromPreview({ type: 'section-error', targets: [target('index', 'main')] });
    const row = screen.getByRole('button', { name: /^Hero.*cannot show this section/ });
    expect(row).toBeTruthy();
    expect(pane.getByText('The preview cannot show this section')).toBeTruthy();
    fromPreview({ type: 'section-error', targets: [] });
    expect(pane.queryByText('The preview cannot show this section')).toBeNull();
  });

  it('shows settings without a way to change them to someone who may only read', async () => {
    const reader = me({ stores: [storeOfMe({ permissions: ['store:read', 'themes:read'] })] });
    const { pane } = await inspect('Hero', fakeApi({ getMe: () => Promise.resolve(reader) }));
    expect(pane.getByRole('textbox', { name: 'Heading' })).toHaveProperty('disabled', true);
    expect(pane.queryByRole('button', { name: /^Reset/ })).toBeNull();
  });
});
