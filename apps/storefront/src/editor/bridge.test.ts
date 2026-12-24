// @vitest-environment jsdom
import { bridgeMessage, type EditorMessage } from '@sb/contracts/editor-bridge';
import { s } from '@sb/theme-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Bridge, startBridge } from './bridge.ts';

const ADMIN = 'https://admin.example.com';
const SCHEMA = { colorAccent: s.color({ label: 'Accent', default: '#0000ff' }) };

let scrolled = vi.fn();
const parent = { postMessage: vi.fn() };
const refresh = vi.fn();
const assign = vi.fn();
let bridge: Bridge | null = null;

/** The test's window as it is within the editor's frame. */
function framed(href = 'https://shop.example.net/products/desk?preview=tok&size=2') {
  return new Proxy(window, {
    get(target, name) {
      if (name === 'parent') return parent;
      if (name === 'location') return { href, assign };
      const value: unknown = Reflect.get(target, name, target);
      return typeof value === 'function' && !/^[A-Z]/.test(String(name))
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

function start(href?: string): void {
  bridge = startBridge({ view: framed(href), adminOrigin: ADMIN, schema: SCHEMA, refresh });
}

function tell(message: EditorMessage, from: { origin?: string; source?: unknown } = {}): void {
  const event = new MessageEvent('message', {
    data: bridgeMessage(message),
    origin: from.origin ?? ADMIN,
  });
  Object.defineProperty(event, 'source', { value: from.source ?? parent });
  window.dispatchEvent(event);
}

const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`No #${id}`);
  return found;
}

function click(id: string, detail = 1): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail });
  element(id).dispatchEvent(event);
  return event;
}

/** Which element an outline is over: each has a width of its own. */
function outlined(kind: 'hover' | 'selected'): string | null {
  const box = document.querySelector<HTMLElement>(`[data-sb-outline="${kind}"]`);
  return box === null || box.hidden ? null : box.style.width;
}

const target = (template: string, sectionId: string, blockId: string | null = null) => ({
  template,
  sectionId,
  blockId,
});

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  document.body.innerHTML = `
    <div id="head" data-w="10" data-sb-template="group.header" data-sb-section-id="main"></div>
    <main data-sb-template="product">
      <div id="hero" data-w="20" data-sb-template="product" data-sb-section-id="main">
        <p id="slide" data-w="30" data-sb-block-id="one"><a id="link" href="/x">x</a></p>
        <a id="more" href="/y">y</a>
      </div>
    </main>
    <p id="outside"></p>`;
  scrolled = vi.fn();
  Element.prototype.scrollIntoView = scrolled;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return { left: 0, top: 0, height: 5, width: Number(this.getAttribute('data-w')) } as DOMRect;
  });
});

afterEach(() => {
  bridge?.stop();
  bridge = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('the bridge in the preview (P5.1.4)', () => {
  it('does nothing in a page that is in no frame', () => {
    expect(startBridge({ view: window, adminOrigin: ADMIN, schema: SCHEMA, refresh })).toBeNull();
    expect(click('more').defaultPrevented).toBe(false);
  });

  it('greets the editor with the page, without the token, then names other pages', () => {
    start();
    bridge?.announce();
    const page = { path: '/products/desk?size=2', template: 'product' };
    expect(parent.postMessage).toHaveBeenLastCalledWith(
      bridgeMessage({ type: 'ready', ...page }),
      ADMIN,
    );
    bridge?.announce();
    expect(parent.postMessage).toHaveBeenLastCalledWith(
      bridgeMessage({ type: 'navigated', ...page }),
      ADMIN,
    );
  });

  it('greets once the page has its content', async () => {
    const page = document.querySelector('main');
    page?.remove();
    start();
    bridge?.announce();
    expect(parent.postMessage).not.toHaveBeenCalled();
    if (page !== null) document.body.append(page);
    await vi.waitFor(() => {
      expect(parent.postMessage).toHaveBeenCalledOnce();
    });
  });

  it('brings what was just added into view once it is on the page, and only then', async () => {
    start();
    tell({ type: 'select', target: target('product', 'added') });
    await nextFrame();
    expect(scrolled).not.toHaveBeenCalled();
    const added = document.createElement('div');
    Object.assign(added.dataset, { sbTemplate: 'product', sbSectionId: 'added' });
    document.querySelector('main')?.append(added);
    await vi.waitFor(() => {
      expect(scrolled).toHaveBeenCalledOnce();
    });
    document.querySelector('main')?.append(document.createElement('p'));
    await nextFrame();
    expect(scrolled).toHaveBeenCalledOnce();
  });

  it('selects on the first click, and lets a click on what is selected through', async () => {
    start();
    expect(click('link').defaultPrevented).toBe(true);
    expect(parent.postMessage).toHaveBeenLastCalledWith(
      bridgeMessage({ type: 'selected', target: target('product', 'main', 'one') }),
      ADMIN,
    );
    await nextFrame();
    expect(outlined('selected')).toBe('30px');

    parent.postMessage.mockClear();
    expect(click('link').defaultPrevented).toBe(false);
    expect(click('more', 0).defaultPrevented).toBe(false);
    expect(click('outside').defaultPrevented).toBe(false);
    expect(parent.postMessage).not.toHaveBeenCalled();

    expect(click('more').defaultPrevented).toBe(true);
    await nextFrame();
    expect(outlined('selected')).toBe('20px');
  });

  it('outlines what the editor selects, told apart by template, and scrolls to it', async () => {
    start();
    tell({ type: 'select', target: target('group.header', 'main') });
    await nextFrame();
    expect(outlined('selected')).toBe('10px');
    expect(scrolled).toHaveBeenCalledOnce();

    // A block that is not on the page: its section.
    tell({ type: 'select', target: target('product', 'main', 'gone') });
    await nextFrame();
    expect(outlined('selected')).toBe('20px');

    tell({ type: 'select', target: null });
    await nextFrame();
    expect(outlined('selected')).toBeNull();
  });

  it('keeps the outline on the element that replaces the selected one', async () => {
    start();
    tell({ type: 'select', target: target('product', 'main', 'one') });
    const anew = element('slide').cloneNode(true) as HTMLElement;
    anew.dataset.w = '33';
    element('slide').replaceWith(anew);
    await vi.waitFor(() => {
      expect(outlined('selected')).toBe('33px');
    });
  });

  it('outlines what the pointer is over, unless it is selected', async () => {
    start();
    const over = (id: string) =>
      element(id).dispatchEvent(new Event('pointermove', { bubbles: true }));
    over('link');
    await nextFrame();
    expect(outlined('hover')).toBe('30px');
    click('link');
    await nextFrame();
    expect(outlined('hover')).toBeNull();
    over('more');
    await nextFrame();
    expect(outlined('hover')).toBe('20px');
    document.documentElement.dispatchEvent(new Event('pointerleave'));
    await nextFrame();
    expect(outlined('hover')).toBeNull();
  });

  it('shows another page with the token, renders again, and stays in the store', () => {
    start();
    tell({ type: 'navigate', path: '/collections?page=2' });
    expect(assign).toHaveBeenLastCalledWith(
      'https://shop.example.net/collections?page=2&preview=tok',
    );
    tell({ type: 'refresh' });
    expect(refresh).toHaveBeenCalledOnce();
    bridge?.stop();
    start('https://shop.example.net/?preview=tok');
    tell({ type: 'navigate', path: '/' });
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenCalledOnce();
  });

  it('shows changes ahead of the server, until the page is rendered with them', () => {
    element('more').dataset.sbSetting = 'label';
    start();
    const label = { target: target('product', 'main'), setting: 'label', format: 'text' } as const;
    tell({ type: 'patch', ...label, value: 'New' });
    tell({ type: 'set-theme-vars', settings: { colorAccent: '#ff0000' } });
    expect(element('more').textContent).toBe('New');
    expect(document.head.innerHTML).toContain('--sb-color-accent:#ff0000');
    tell({ type: 'refresh' });
    bridge?.refreshed();
    // The rendering the test does not do had nothing new.
    expect(element('more').textContent).toBe('y');
    expect(document.head.innerHTML).not.toContain('--sb-color-accent');
  });

  it('tells the editor which sections cannot be shown, when that changes', async () => {
    start();
    bridge?.announce();
    const errors = () =>
      parent.postMessage.mock.calls
        .map(([message]) => message as { type: string; targets?: unknown })
        .filter(({ type }) => type === 'section-error')
        .map(({ targets }) => targets);
    await nextFrame();
    expect(errors()).toEqual([]);
    const placeholder = document.createElement('div');
    placeholder.dataset.sbSectionError = '';
    element('hero').append(placeholder);
    await vi.waitFor(() => {
      expect(errors()).toEqual([[target('product', 'main')]]);
    });
    element('slide').remove();
    await nextFrame();
    placeholder.remove();
    await vi.waitFor(() => {
      expect(errors()).toEqual([[target('product', 'main')], []]);
    });
  });

  it('hears only its parent, at the admin’s origin', async () => {
    start();
    const message: EditorMessage = { type: 'select', target: target('product', 'main') };
    tell(message, { origin: 'https://evil.example.com' });
    tell(message, { source: {} });
    tell({ type: 'refresh' }, { origin: 'null' });
    await nextFrame();
    expect(outlined('selected')).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('leaves nothing behind when it stops', () => {
    start();
    bridge?.stop();
    expect(document.querySelector('[data-sb-outline]')).toBeNull();
    expect(click('more').defaultPrevented).toBe(false);
  });
});
