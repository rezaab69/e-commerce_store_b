import {
  bridgeMessage,
  type EditorMessage,
  type Geometry,
  type PreviewMessage,
  type PreviewTarget,
  readEditorMessage,
} from '@sb/contracts/editor-bridge';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeApi, IDS } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const EDITOR = `/stores/${IDS.store}/editor/${IDS.themeInstance}`;
const STORE = 'http://northwind.stores.localhost:3000';

let sent: (EditorMessage | null)[] = [];
const frameWindow = {
  postMessage: (data: unknown) => {
    sent.push(readEditorMessage(data));
  },
};

beforeEach(() => {
  sent = [];
  window.localStorage.clear();
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(
    // The bridge needs nothing else of the frame's window.
    frameWindow as unknown as Window,
  );
  // Nothing is laid out here: the preview's pane is as large as a page of a desktop.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1_280);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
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

const target = (sectionId: string, blockId: string | null = null, template = 'index') =>
  ({ template, sectionId, blockId }) satisfies PreviewTarget;
const HERO = target('main');
const SLIDE = target('main', 'one');

/** Selects an element as a click in the preview does, which then says where it is. */
function selectOnPage(it: PreviewTarget, geometry: Partial<Geometry> = {}): void {
  fromPreview({ type: 'selected', target: it });
  fromPreview({
    type: 'geometry',
    geometry: {
      ...{ target: it, x: 100, y: 200, width: 400, height: 300, around: 800, rtl: false },
      marked: [],
      ...geometry,
    },
  });
}

async function openEditor(api = fakeApi()) {
  const rendered = renderAdmin(EDITOR, api);
  await screen.findByTitle('Preview of the store');
  fromPreview({ type: 'ready', path: '/', template: 'index' });
  const home = await screen.findByRole('region', { name: 'Home page' });
  await within(home).findByRole('button', { name: 'Hero' });
  return { ...rendered, home };
}

const rowsOf = (group: HTMLElement) =>
  within(group)
    .getAllByRole('button')
    .filter((button) => button.hasAttribute('aria-keyshortcuts'));
const names = (group: HTMLElement) => rowsOf(group).map(({ textContent }) => textContent);
/** The editor's own: a rich text field has another. */
const undoButton = () => screen.getAllByRole('button', { name: 'Undo' })[0]!;
const lastStyle = () => sent.findLast((message) => message?.type === 'style');
const key = (init: KeyboardEventInit) => {
  fireEvent.keyDown(document.body, init);
};

describe('the canvas (P5-WP11)', () => {
  it('has tools beside the selected element, for a section and a block', async () => {
    const { user, home } = await openEditor();
    expect(screen.queryByRole('toolbar')).toBeNull();
    selectOnPage(HERO);
    const tools = within(screen.getByRole('toolbar', { name: 'Tools for Hero' }));
    expect(tools.getByRole('button', { name: 'Move up' }).hasAttribute('disabled')).toBe(true);
    await user.click(tools.getByRole('button', { name: 'Move down' }));
    expect(names(home)).toEqual(['Rich textHidden', 'Hero', 'Slide', 'SlideHidden']);
    await user.click(tools.getByRole('button', { name: 'Hide' }));
    expect(names(home)[1]).toBe('HeroHidden');

    selectOnPage(SLIDE);
    await user.click(
      within(screen.getByRole('toolbar', { name: 'Tools for Slide' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    expect(names(home)).toEqual(['Rich textHidden', 'HeroHidden', 'SlideHidden']);
  });

  it('puts the tools where they cover nothing of the element: above it, or else below', async () => {
    await openEditor();
    const top = () => screen.getByRole('toolbar').style.top;
    selectOnPage(SLIDE, { y: 200, height: 300 });
    expect(top()).toBe('156px');
    selectOnPage(SLIDE, { y: 0, height: 80 });
    expect(top()).toBe('94px');
    selectOnPage(SLIDE, { y: 0, height: 790 });
    expect(top()).toBe('4px');
  });

  it('sets the width with the keys, for the screen the preview shows', async () => {
    const { user } = await openEditor();
    selectOnPage(SLIDE);
    const width = screen.getByRole('slider', { name: 'Width' });
    expect(width.getAttribute('aria-valuenow')).toBe('50');
    fireEvent.keyDown(width, { key: 'ArrowRight' });
    expect(lastStyle()).toMatchObject({ target: SLIDE, style: { base: { width: '51%' } } });
    await user.click(screen.getAllByRole('button', { name: 'Mobile' })[0]!);
    selectOnPage(SLIDE, { x: 0, width: 175, around: 350 });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Width' }), {
      key: 'ArrowLeft',
      shiftKey: true,
    });
    expect(lastStyle()).toMatchObject({
      style: { base: { width: '51%' }, mobile: { width: '40%' } },
    });
  });

  it('moves the other way where lines run to the left', async () => {
    await openEditor();
    selectOnPage(SLIDE, { rtl: true });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Width' }), { key: 'ArrowLeft' });
    expect(lastStyle()).toMatchObject({ style: { base: { width: '51%' } } });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Move out of its place' }), {
      key: 'ArrowRight',
      shiftKey: true,
    });
    expect(lastStyle()).toMatchObject({ style: { base: { offsetX: '-10px', offsetY: '0px' } } });
  });

  it('drags the least height of a section, as one change to undo', async () => {
    const { user } = await openEditor();
    selectOnPage(HERO);
    expect(screen.queryByRole('slider', { name: 'Width' })).toBeNull();
    const height = screen.getByRole('slider', { name: 'Least height' });
    fireEvent.pointerDown(height, { button: 0, pointerId: 1, clientX: 0, clientY: 100 });
    fireEvent.pointerMove(height, { pointerId: 1, clientX: 0, clientY: 120 });
    fireEvent.pointerMove(height, { pointerId: 1, clientX: 0, clientY: 150 });
    fireEvent.pointerUp(height, { pointerId: 1 });
    expect(lastStyle()).toMatchObject({ style: { base: { minHeight: '350px' } } });
    await user.click(undoButton());
    expect(lastStyle()).toMatchObject({ target: HERO, style: null });
  });

  it('moves what is dragged by its grip to where the page says it would go', async () => {
    const { home } = await openEditor();
    selectOnPage(HERO);
    const grip = screen.getByTitle('Drag to move');
    fireEvent.pointerDown(grip, { button: 0, pointerId: 1, clientX: 5, clientY: 5 });
    fireEvent.pointerMove(grip, { pointerId: 1, clientX: 30, clientY: 40 });
    expect(sent.at(-1)).toMatchObject({
      type: 'drag-over',
      into: { kind: 'section', templates: ['index'] },
    });
    fromPreview({
      type: 'drop-place',
      place: { template: 'index', sectionId: 'intro', blockId: null, edge: 'after' },
    });
    fireEvent.pointerUp(grip, { pointerId: 1 });
    expect(sent.some((message) => message?.type === 'drag-end')).toBe(true);
    expect(names(home)).toEqual(['Rich textHidden', 'Hero', 'Slide', 'SlideHidden']);
  });

  it('edits a text where it stands, and stores what is typed', async () => {
    const { api } = await openEditor();
    fromPreview({ type: 'edit-asked', target: HERO, setting: 'heading' });
    expect(sent.at(-1)).toMatchObject({
      type: 'edit',
      target: HERO,
      setting: 'heading',
      multiline: false,
      maxLength: 120,
    });
    fromPreview({ type: 'edited', target: HERO, setting: 'heading', value: 'Spring', done: true });
    await waitFor(() => {
      expect(api.patchThemeTemplate).toHaveBeenCalled();
    });
    expect(JSON.stringify(vi.mocked(api.patchThemeTemplate).mock.calls.at(-1)?.[0].body)).toContain(
      'Spring',
    );
    // Rich text is edited in its field.
    sent = [];
    fromPreview({ type: 'edit-asked', target: HERO, setting: 'body' });
    expect(sent.some((message) => message?.type === 'edit')).toBe(false);
  });
});

describe('several elements, the clipboard and the keys (P5-WP11)', () => {
  it('chooses several with Ctrl, and hides them as one change', async () => {
    const { user, home } = await openEditor();
    fromPreview({ type: 'selected', target: HERO });
    fromPreview({ type: 'selected', target: target('intro'), additive: true });
    expect(sent.at(-1)).toMatchObject({ type: 'select', target: target('intro'), others: [HERO] });
    const inspector = within(screen.getByRole('complementary', { name: 'Inspector' }));
    expect(inspector.getByRole('heading', { name: '2 elements chosen' })).toBeTruthy();
    await user.click(inspector.getByRole('button', { name: 'Hide' }));
    expect(names(home)[0]).toBe('HeroHidden');
    await user.click(undoButton());
    expect(names(home)[0]).toBe('Hero');
    // An element of another part of the page is chosen alone.
    fromPreview({ type: 'selected', target: target('main', null, 'group.header'), additive: true });
    expect(inspector.queryByRole('heading', { name: '2 elements chosen' })).toBeNull();
  });

  it('copies, pastes and removes with the keys', async () => {
    const { home } = await openEditor();
    fromPreview({ type: 'selected', target: target('intro') });
    key({ key: 'c', ctrlKey: true });
    key({ key: 'v', ctrlKey: true });
    expect(names(home).filter((name) => name.startsWith('Rich text'))).toHaveLength(2);
    // As pressed in the preview.
    fromPreview({
      type: 'key',
      pressed: { key: 'Delete', command: false, shift: false, alt: false },
    });
    expect(names(home).filter((name) => name.startsWith('Rich text'))).toHaveLength(1);
    key({ key: 'z', ctrlKey: true });
    expect(names(home).filter((name) => name.startsWith('Rich text'))).toHaveLength(2);
    key({ key: 'Escape' });
    expect(
      screen.getByRole('button', { name: 'Theme settings' }).getAttribute('aria-current'),
    ).toBe('true');
  });

  it('leaves keys that are pressed in a field alone', async () => {
    const { home } = await openEditor();
    fromPreview({ type: 'selected', target: HERO });
    const heading = await screen.findByRole('textbox', { name: 'Heading' });
    fireEvent.keyDown(heading, { key: 'Delete' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Style' }), { key: 'Delete' });
    expect(names(home)[0]).toBe('Hero');
  });

  it('keeps what is locked as it is, until it is unlocked', async () => {
    const { user, home } = await openEditor();
    selectOnPage(HERO);
    await user.click(
      within(screen.getByRole('toolbar', { name: 'Tools for Hero' })).getByRole('button', {
        name: 'Lock',
      }),
    );
    key({ key: 'Delete' });
    expect(names(home)[0]).toBe('HeroLocked');
    expect(screen.getByText('What is locked stays')).toBeTruthy();
    expect(screen.queryByText('Removed. Undo brings it back.')).toBeNull();
    const inspector = within(screen.getByRole('complementary', { name: 'Inspector' }));
    expect(inspector.getByRole<HTMLInputElement>('textbox', { name: 'Heading' }).disabled).toBe(
      true,
    );
    await user.click(inspector.getByRole('button', { name: 'Unlock' }));
    key({ key: 'Delete' });
    expect(names(home)).toEqual(['Rich textHidden']);
  });

  it('lists the shortcuts', async () => {
    const { user } = await openEditor();
    key({ key: '?', shiftKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dialog).getByText('Duplicate')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
  });
});

describe('the look of an element (ADR-031)', () => {
  it('is set for a screen and a part of it, and taken off again', async () => {
    const { user } = await openEditor();
    selectOnPage(HERO, { marked: ['heading'] });
    const inspector = within(screen.getByRole('complementary', { name: 'Inspector' }));
    await user.click(inspector.getByRole('button', { name: 'Style' }));
    fireEvent.change(inspector.getByLabelText('Inside, top'), { target: { value: '24' } });
    expect(lastStyle()).toMatchObject({ style: { base: { paddingBlockStart: '24px' } } });

    await user.click(inspector.getByRole('button', { name: 'Mobile' }));
    expect((await screen.findByTitle<HTMLIFrameElement>('Preview of the store')).style.width).toBe(
      '375px',
    );
    const top = inspector.getByLabelText<HTMLInputElement>('Inside, top');
    expect([top.value, top.placeholder]).toEqual(['', '24']);
    // What is not a length stays in the field.
    const before = sent.length;
    fireEvent.change(top, { target: { value: 'wide' } });
    expect(top.getAttribute('aria-invalid')).toBe('true');
    expect(sent).toHaveLength(before);
    fireEvent.change(top, { target: { value: '1rem' } });
    expect(lastStyle()).toMatchObject({ style: { mobile: { paddingBlockStart: '1rem' } } });
    await user.click(inspector.getByRole('button', { name: 'Remove the value of: Inside, top' }));
    expect(lastStyle()).toMatchObject({ style: { base: { paddingBlockStart: '24px' } } });

    await user.click(inspector.getByRole('combobox', { name: 'Part' }));
    await user.click(await screen.findByRole('option', { name: 'Heading' }));
    await user.click(inspector.getByRole('button', { name: 'Under the pointer' }));
    fireEvent.change(inspector.getByLabelText('Text color'), { target: { value: '#ff0000' } });
    expect(lastStyle()).toMatchObject({
      style: { parts: { heading: { hover: { color: '#ff0000' } } } },
    });
  });

  it('takes a color of the theme, which follows it', async () => {
    const { user } = await openEditor();
    selectOnPage(HERO);
    const inspector = within(screen.getByRole('complementary', { name: 'Inspector' }));
    await user.click(inspector.getByRole('button', { name: 'Style' }));
    await user.click(
      inspector.getByRole('combobox', { name: 'Color of the theme: Background color' }),
    );
    await user.click(await screen.findByRole('option', { name: 'Accent' }));
    expect(lastStyle()).toMatchObject({
      style: { base: { backgroundColor: 'theme:colorAccent' } },
    });
  });

  it('has an entrance that plays at once, and CSS that is checked', async () => {
    const { user } = await openEditor();
    selectOnPage(HERO);
    const inspector = within(screen.getByRole('complementary', { name: 'Inspector' }));
    await user.click(inspector.getByRole('button', { name: 'Advanced' }));
    await user.click(inspector.getByRole('combobox', { name: 'Animation' }));
    await user.click(await screen.findByRole('option', { name: 'Rise' }));
    expect(lastStyle()).toMatchObject({ style: { animation: { name: 'rise' } } });
    expect(sent.at(-1)).toMatchObject({ type: 'replay', target: HERO });

    const css = inspector.getByRole('textbox', { name: 'CSS of this element' });
    const before = sent.length;
    fireEvent.change(css, { target: { value: '& { color: red' } });
    expect(inspector.getByRole('alert').textContent).toContain('not closed');
    expect(sent).toHaveLength(before);
    fireEvent.change(css, { target: { value: '& { color: red }' } });
    expect(lastStyle()).toMatchObject({ style: { css: '& { color: red }' } });
  });

  it('is copied from one element to another', async () => {
    const { user } = await openEditor();
    selectOnPage(SLIDE);
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Width' }), { key: 'ArrowRight' });
    await user.click(screen.getAllByRole('button', { name: 'Actions for Slide' })[0]!);
    await user.click(await screen.findByRole('menuitem', { name: 'Copy the look' }));
    await user.click(screen.getAllByRole('button', { name: 'Actions for Slide' })[1]!);
    await user.click(await screen.findByRole('menuitem', { name: 'Paste the look' }));
    const last = lastStyle();
    expect(last).toMatchObject({ style: { base: { width: '51%' } } });
    expect(last?.type === 'style' && last.target.blockId).not.toBe('one');
  });
});

describe('the section library (THM-013, THM-018)', () => {
  it('finds a ready-made section and puts it after the chosen one', async () => {
    const { user, home } = await openEditor();
    selectOnPage(HERO);
    await user.click(screen.getByRole('button', { name: 'Add a section below' }));
    const library = within(await screen.findByRole('dialog', { name: 'Section library' }));
    await user.type(library.getByRole('searchbox', { name: 'Search sections' }), 'tall');
    expect(library.queryByRole('button', { name: /Slideshow/ })).toBeNull();
    await user.click(library.getByRole('button', { name: /Tall hero/ }));
    expect(names(home)).toEqual(['Hero', 'Slide', 'SlideHidden', 'Hero', 'Rich textHidden']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps a section under a name, and puts it in again', async () => {
    const saved = {
      id: 'ssec_01h455vb4pex5vsknk084sn01a',
      name: 'Our promise',
      themeSlug: 'base',
      sections: [{ type: 'rich-text', settings: {} }],
      createdAt: '2026-12-30T09:00:00.000Z',
    };
    const createSavedSection = vi.fn(() => Promise.resolve(saved));
    const deleteSavedSection = vi.fn(() => Promise.resolve(undefined));
    const { user, home } = await openEditor(
      fakeApi({
        createSavedSection,
        deleteSavedSection,
        listSavedSections: () => Promise.resolve({ data: [saved] }),
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Actions for Hero' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Save for later…' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Save for later/ }));
    const name = dialog.getByRole<HTMLInputElement>('textbox', { name: 'Name' });
    expect(name.value).toBe('Hero');
    await user.clear(name);
    await user.type(name, 'Our hero');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(createSavedSection).toHaveBeenCalledWith(
        expect.objectContaining({ body: expect.objectContaining({ name: 'Our hero' }) as unknown }),
      );
    });

    await user.click(screen.getByRole('button', { name: 'Add section to Home page' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Browse the library…' }));
    const library = within(await screen.findByRole('dialog', { name: 'Section library' }));
    // Among all of them too, where the search finds it.
    const search = library.getByRole('searchbox', { name: 'Search sections' });
    await user.type(search, 'promise');
    expect(await library.findByRole('button', { name: /^Our promise/ })).toBeTruthy();
    expect(library.queryByText('No section matches.')).toBeNull();
    await user.clear(search);
    await user.click(library.getByRole('button', { name: 'Saved' }));
    await user.click(await library.findByRole('button', { name: /^Our promise/ }));
    expect(names(home)).toHaveLength(5);
    expect(names(home).at(-1)).toBe('Rich text');
  });
});
