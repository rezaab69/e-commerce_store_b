import {
  bridgeMessage,
  type PreviewMessage,
  type PreviewTarget,
  readEditorMessage,
} from '@sb/contracts/editor-bridge';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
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
    expect(
      within(home)
        .getAllByRole('button')
        .map(({ textContent }) => textContent),
    ).toEqual(['Hero', 'Slide', 'SlideHidden', 'Rich textHidden']);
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
