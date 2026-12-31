// What moves on a page only when a shopper asks: rails, slides, tabs, the bar that stays, and the menus.
import { type ClientVariant, ProductProvider } from '@sb/theme-base/kit/client';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { measured, scrolled, likeABrowser } from '../../test/browser.ts';
import { MenuBehavior } from './menu-behavior.tsx';
import { Rail } from './rail.tsx';
import { Slides } from './slides.tsx';
import { StickyBuy } from './sticky-buy.tsx';
import { Tabs } from './tabs.tsx';

likeABrowser();

/** The one element of a page that `selector` names. */
function one(container: Element, selector: string): Element {
  const [element] = container.querySelectorAll(selector);
  if (element === undefined) throw new Error(`There is no ${selector}`);
  return element;
}

const button = (name: string) => screen.getByRole('button', { name });

describe('a rail', () => {
  const rail = (
    <Rail className="pieces" labels={{ previous: 'Back', next: 'On' }}>
      <p>pieces</p>
    </Rail>
  );
  const widen = (container: HTMLElement, scrollLeft: number) => {
    const track = one(container, '.rail__track');
    measured(track, { clientWidth: 300, scrollWidth: 900, scrollLeft });
    fireEvent.scroll(track);
  };

  it('has buttons only where there is more than the screen shows', () => {
    const { container } = render(rail);
    expect(screen.queryByRole('button')).toBeNull();
    widen(container, 0);
    expect(button('Back').getAttribute('aria-disabled')).toBe('true');
    expect(button('On').getAttribute('aria-disabled')).toBe('false');
    widen(container, 600);
    expect(button('Back').getAttribute('aria-disabled')).toBe('false');
    expect(button('On').getAttribute('aria-disabled')).toBe('true');
  });

  it('goes a screen on, in the direction of the page', () => {
    const { container } = render(rail);
    widen(container, 300);
    fireEvent.click(button('On'));
    expect(scrolled).toHaveBeenLastCalledWith({ left: 300, behavior: 'smooth' });
    document.documentElement.dir = 'rtl';
    fireEvent.click(button('On'));
    expect(scrolled).toHaveBeenLastCalledWith({ left: -300, behavior: 'smooth' });
    fireEvent.click(button('Back'));
    expect(scrolled).toHaveBeenLastCalledWith({ left: 300, behavior: 'smooth' });
  });
});

describe('slides', () => {
  const slides = (names: readonly string[]) => (
    <Slides labels={{ previous: 'Back', next: 'On', slides: names.map((name) => `Show ${name}`) }}>
      {names.map((name) => (
        <p key={name}>{name}</p>
      ))}
    </Slides>
  );

  it('has no controls for one', () => {
    render(slides(['one']));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('follows the strip and leads it', () => {
    const { container } = render(slides(['one', 'two', 'three']));
    const track = one(container, '.slides__track');
    measured(track, { clientWidth: 400, scrollLeft: 0 });
    expect(button('Show one').getAttribute('aria-current')).toBe('true');
    expect(button('Back').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button('On'));
    expect(scrolled).toHaveBeenLastCalledWith({ left: 400, behavior: 'smooth' });
    measured(track, { scrollLeft: 800 });
    fireEvent.scroll(track);
    expect(button('Show three').getAttribute('aria-current')).toBe('true');
    expect(button('On').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button('Back'));
    expect(scrolled).toHaveBeenLastCalledWith({ left: 400, behavior: 'smooth' });
    document.documentElement.dir = 'rtl';
    fireEvent.click(button('Show three'));
    expect(scrolled).toHaveBeenLastCalledWith({ left: -800, behavior: 'smooth' });
  });
});

describe('tabs', () => {
  const tabs = (
    <Tabs
      label="Lists"
      tabs={['New', 'Coats', 'Tops'].map((label) => ({
        id: label.toLowerCase(),
        label,
        panel: <p>{`${label} pieces`}</p>,
      }))}
    />
  );
  const chosen = () => screen.getByRole('tab', { selected: true }).textContent;
  const key = (name: string) => fireEvent.keyDown(screen.getByRole('tablist'), { key: name });

  it('shows the list of the chosen tab', () => {
    render(tabs);
    expect(screen.getByRole('tabpanel', { name: 'New' }).textContent).toBe('New pieces');
    fireEvent.click(screen.getByRole('tab', { name: 'Tops' }));
    expect(screen.getByRole('tabpanel').textContent).toBe('Tops pieces');
  });

  it('goes from tab to tab with the keys, in the direction of the page', () => {
    render(tabs);
    key('ArrowRight');
    expect(chosen()).toBe('Coats');
    expect(document.activeElement?.textContent).toBe('Coats');
    key('End');
    expect(chosen()).toBe('Tops');
    key('ArrowRight');
    expect(chosen()).toBe('New');
    key('ArrowLeft');
    expect(chosen()).toBe('Tops');
    key('Home');
    document.documentElement.dir = 'rtl';
    key('ArrowLeft');
    expect(chosen()).toBe('Coats');
    key('a');
    expect(chosen()).toBe('Coats');
  });
});

describe('the bar that stays', () => {
  const variant = (available: boolean): [ClientVariant] => [
    { id: 'red-m', options: ['Red', 'M'], available, imageId: null, priceKey: 'one' },
  ];
  const bar = (available = true) => (
    <ProductProvider
      variants={variant(available)}
      initialVariantId="red-m"
      initialMediaId={null}
      formId="buy"
    >
      <form id="buy" />
      <StickyBuy
        title="Dress"
        prices={{ one: <span>$10</span> }}
        addLabel="Add to bag"
        soldOutLabel="Sold out"
      />
    </ProductProvider>
  );
  let report: IntersectionObserverCallback;
  const disconnect = vi.fn();
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe = vi.fn();
        disconnect = disconnect;
        constructor(callback: IntersectionObserverCallback) {
          report = callback;
        }
      },
    );
  });
  const see = (isIntersecting: boolean) => {
    act(() => {
      report([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
    });
  };

  it('shows the choice once the form is past, and sends that form', () => {
    const { container, unmount } = render(bar());
    const own = container.querySelector<HTMLElement>('.sticky-buy');
    expect(own?.hidden).toBe(true);
    see(false);
    expect(own?.hidden).toBe(false);
    expect(own?.textContent).toContain('Red · M');
    expect(button('Add to bag').getAttribute('form')).toBe('buy');
    see(true);
    expect(own?.hidden).toBe(true);
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it('says when the choice is sold out', () => {
    render(bar(false));
    see(false);
    expect((button('Sold out') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the menus', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const menus = (
    <>
      <MenuBehavior>
        <nav className="mega">
          {['Clothing', 'Shoes'].map((name) => (
            <details key={name} data-testid={name}>
              <summary>{name}</summary>
              <a href={`/${name}`}>{`All ${name}`}</a>
            </details>
          ))}
        </nav>
        <details className="header__drawer" data-testid="drawer">
          <summary>Menu</summary>
        </details>
      </MenuBehavior>
      <button type="button">Elsewhere</button>
    </>
  );
  const panel = (name: string) => screen.getByTestId<HTMLDetailsElement>(name);
  const opened = () =>
    ['Clothing', 'Shoes', 'drawer'].filter((name) => panel(name).open).join(', ');
  const point = (type: string, target: Element, pointerType = 'mouse') => {
    const event = new MouseEvent(type, { bubbles: type !== 'pointerleave' });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    fireEvent(target, event);
  };

  it('opens a panel a mouse rests on, one at a time, and closes it after the mouse has left', () => {
    const { container } = render(menus);
    point('pointerover', screen.getByText('Clothing'));
    expect(opened()).toBe('');
    vi.advanceTimersByTime(100);
    expect(opened()).toBe('Clothing');
    point('pointerover', screen.getByText('Shoes'));
    vi.advanceTimersByTime(100);
    expect(opened()).toBe('Shoes');
    point('pointerleave', one(container, '.header__start'));
    vi.advanceTimersByTime(100);
    expect(opened()).toBe('Shoes');
    vi.advanceTimersByTime(200);
    expect(opened()).toBe('');
  });

  it('leaves touch to the disclosures', () => {
    render(menus);
    point('pointerover', screen.getByText('Clothing'), 'touch');
    vi.advanceTimersByTime(500);
    expect(opened()).toBe('');
  });

  it('closes the other panel when one is pressed', () => {
    render(menus);
    panel('Clothing').open = true;
    fireEvent.click(screen.getByText('Shoes'));
    expect(panel('Clothing').open).toBe(false);
    fireEvent.click(screen.getByText('All Shoes'));
  });

  it('closes with Escape and gives the focus back to what opened it', () => {
    render(menus);
    panel('Clothing').open = true;
    screen.getByText('All Clothing').focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(opened()).toBe('');
    expect(document.activeElement).toBe(screen.getByText('Clothing'));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'a' });
  });

  it.each(['pointerdown', 'focusin'])('closes on %s elsewhere, the narrow menu too', (type) => {
    render(menus);
    panel('drawer').open = true;
    point(type, screen.getByText('Menu'));
    expect(opened()).toBe('drawer');
    point(type, button('Elsewhere'));
    expect(opened()).toBe('');
  });
});
