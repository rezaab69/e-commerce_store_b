// The wish list in the browser: kept by it alone, the same in every heart and tab, and safe to read
// whatever a storage holds.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { likeABrowser } from '../../test/browser.ts';
import { WishButton, Wishlist } from './wishlist.tsx';
import { parseWishes, resetWishes, type WishedPiece, WISHES_MAX } from './wishlist-store.ts';

const piece = (id: string): WishedPiece => ({
  id,
  title: `Dress ${id}`,
  href: `/products/${id}`,
  image: `https://images.example/${id}.webp`,
});

const LABELS = {
  title: 'Wish list',
  open: 'Open the wish list',
  close: 'Close',
  empty: 'Nothing saved yet.',
  remove: 'Remove',
  note: 'Kept in this browser only.',
};

const page = (
  <>
    <Wishlist labels={LABELS} emptyAction={<a href="/collections">Look around</a>} />
    <WishButton piece={piece('a')} label="Save Dress a" />
    <WishButton piece={piece('a')} label="Save Dress a too" />
    <WishButton piece={piece('b')} label="Save Dress b" />
  </>
);

const heart = (name: string) => screen.getByRole('button', { name });
const isPressed = (name: string) => heart(name).getAttribute('aria-pressed');
const openList = () => {
  fireEvent.click(screen.getByRole('button', { name: /^Open the wish list/u }));
  return screen.getByRole('dialog', { name: 'Wish list' });
};

likeABrowser();

describe('the wish list', () => {
  it('begins empty on the server, whatever the browser keeps', () => {
    window.localStorage.setItem('sb-wishlist', JSON.stringify([piece('a')]));
    const html = renderToString(page);
    expect(html).not.toContain('aria-pressed="true"');
    expect(html).not.toContain('wishlist-link__count');
  });

  it('saves a piece in every heart of it, counts it and keeps it for the next page', () => {
    render(page);
    fireEvent.click(heart('Save Dress a'));
    expect([isPressed('Save Dress a'), isPressed('Save Dress a too')]).toEqual(['true', 'true']);
    expect(isPressed('Save Dress b')).toBe('false');
    fireEvent.click(heart('Save Dress b'));
    expect(heart('Open the wish list 2')).toBeDefined();
    resetWishes();
    expect(parseWishes(window.localStorage.getItem('sb-wishlist')).map(({ id }) => id)).toEqual([
      'b',
      'a',
    ]);
    fireEvent.click(heart('Save Dress a too'));
    expect(isPressed('Save Dress a')).toBe('false');
  });

  it('lists the pieces with links, the newest first, and takes one off without losing the focus', () => {
    render(page);
    fireEvent.click(heart('Save Dress a'));
    fireEvent.click(heart('Save Dress b'));
    const list = openList();
    expect(
      within(list)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/products/b', '/products/a']);
    expect(within(list).getByText('Kept in this browser only.')).toBeDefined();
    fireEvent.click(within(list).getByRole('button', { name: 'Remove Dress b' }));
    expect(within(list).getAllByRole('link')).toHaveLength(1);
    expect(list.contains(document.activeElement)).toBe(true);
    fireEvent.click(within(list).getByRole('button', { name: 'Remove Dress a' }));
    expect(within(list).getByText('Nothing saved yet.')).toBeDefined();
    expect(within(list).getByRole('link', { name: 'Look around' })).toBeDefined();
    fireEvent.click(within(list).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('follows another tab, and a storage that was cleared', () => {
    const { unmount } = render(page);
    const tell = (key: string | null, newValue: string | null) => {
      act(() => {
        window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
      });
    };
    tell('something-else', 'x');
    expect(isPressed('Save Dress a')).toBe('false');
    tell('sb-wishlist', JSON.stringify([piece('a')]));
    expect(isPressed('Save Dress a')).toBe('true');
    tell(null, null);
    expect(isPressed('Save Dress a')).toBe('false');
    unmount();
  });

  it('lasts as long as the page where the browser keeps nothing', () => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);
    render(page);
    fireEvent.click(heart('Save Dress a'));
    expect(isPressed('Save Dress a')).toBe('true');
    vi.restoreAllMocks();
  });

  it('keeps no more than fits', () => {
    const many = Array.from({ length: WISHES_MAX + 5 }, (_, index) => piece(String(index)));
    expect(parseWishes(JSON.stringify(many))).toHaveLength(WISHES_MAX);
  });

  it.each([
    ['no JSON', '{'],
    ['no list', '{"id":"a"}'],
    ['a piece without a title', JSON.stringify([{ ...piece('a'), title: '' }])],
    ['a script for an address', JSON.stringify([{ ...piece('a'), href: 'javascript:alert(1)' }])],
    ["another site's address", JSON.stringify([{ ...piece('a'), href: '//evil.example/' }])],
    ['the same with a backslash', JSON.stringify([{ ...piece('a'), href: '/\\evil.example/' }])],
    ['a script for a picture', JSON.stringify([{ ...piece('a'), image: 'javascript:alert(1)' }])],
    ['nothing in it', '[null, 3, "a"]'],
  ])('reads %s as an empty list', (_, text) => {
    expect(parseWishes(text)).toEqual([]);
  });
});
