// The pictures of a product: the one of the chosen color first, each as large as the screen.
import { type ClientVariant, ProductProvider, useProduct } from '@sb/theme-base/kit/client';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { measured, scrolled, likeABrowser } from '../../test/browser.ts';
import { LookGallery, type LookPicture } from './look-gallery.tsx';

const VARIANTS = ['red', 'blue'].map((color): ClientVariant => ({
  id: color,
  options: [color],
  available: true,
  imageId: `${color}-front`,
  priceKey: 'one',
})) as [ClientVariant, ClientVariant];

const pictures = ['red-front', 'red-back', 'blue-front'].map((id, index): LookPicture => ({
  id,
  image: <span>{id}</span>,
  large: <span>{`large ${id}`}</span>,
  label: `Enlarge image ${String(index + 1)} of 3`,
  place: `${String(index + 1)} / 3`,
}));
const LABELS = {
  gallery: 'Images',
  close: 'Close',
  previous: 'Previous image',
  next: 'Next image',
};

const PickBlue = () => {
  const { select } = useProduct();
  return (
    <button
      type="button"
      onClick={() => {
        select(VARIANTS[1]);
      }}
    >
      Blue
    </button>
  );
};
const show = (shown = pictures) =>
  render(
    <ProductProvider
      variants={VARIANTS}
      initialVariantId="red"
      initialMediaId="red-front"
      formId="form"
    >
      <LookGallery pictures={shown} layout="mosaic" labels={LABELS} />
      <PickBlue />
    </ProductProvider>,
  );
const order = () =>
  screen.getAllByRole('button', { name: /^Enlarge/u }).map(({ textContent }) => textContent);
const enlarged = () => within(screen.getByRole('dialog', { name: 'Images' }));

likeABrowser();

describe('the gallery', () => {
  it('begins with the picture of the chosen color, and goes back to its start', () => {
    show();
    expect(order()).toEqual(['red-front', 'red-back', 'blue-front']);
    scrolled.mockReset();
    fireEvent.click(screen.getByRole('button', { name: 'Blue' }));
    expect(order()).toEqual(['blue-front', 'red-front', 'red-back']);
    expect(scrolled).toHaveBeenCalledWith({ left: 0 });
  });

  it('says which picture of the strip is shown, also from right to left', () => {
    show();
    expect(screen.getByText('1 / 3')).toBeDefined();
    const strip = screen.getByRole('list');
    measured(strip, { clientWidth: 300, scrollLeft: -600 });
    fireEvent.scroll(strip);
    expect(screen.getByText('3 / 3')).toBeDefined();
  });

  it('enlarges a picture and turns to the others with buttons and keys', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Enlarge image 2 of 3' }));
    const zoom = enlarged();
    expect(zoom.getByText('large red-back')).toBeDefined();
    fireEvent.click(zoom.getByRole('button', { name: 'Next image' }));
    expect(zoom.getByText('large blue-front')).toBeDefined();
    fireEvent.click(zoom.getByRole('button', { name: 'Next image' }));
    expect(zoom.getByText('large red-front')).toBeDefined();
    fireEvent.click(zoom.getByRole('button', { name: 'Previous image' }));
    expect(zoom.getByText('large blue-front')).toBeDefined();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' });
    expect(zoom.getByText('large red-back')).toBeDefined();
    document.documentElement.dir = 'rtl';
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' });
    expect(zoom.getByText('large blue-front')).toBeDefined();
    fireEvent.click(zoom.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('large blue-front')).toBeNull();
  });

  it('has nothing to turn to with one picture, and nothing at all without any', () => {
    const { unmount } = show(pictures.slice(0, 1));
    fireEvent.click(screen.getByRole('button', { name: 'Enlarge image 1 of 3' }));
    expect(enlarged().queryByRole('button', { name: 'Next image' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' });
    expect(enlarged().getByText('large red-front')).toBeDefined();
    unmount();
    show([]);
    expect(screen.queryByRole('group', { name: 'Images' })).toBeNull();
  });
});
