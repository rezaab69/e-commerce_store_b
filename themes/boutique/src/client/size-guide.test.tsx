// The size guide: the merchant's chart in either unit, the size that fits what was measured, and the
// picker of the page that takes it. Nothing of it is sent anywhere.
import { type ClientVariant, ProductProvider, useProduct } from '@sb/theme-base/kit/client';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { fetchMock, likeABrowser } from '../../test/browser.ts';
import type { SizeChart } from '../size-chart.ts';
import { SizeGuide } from './size-guide.tsx';

const chart: SizeChart = {
  corner: 'Size',
  columns: ['Bust', 'Waist'],
  rows: [
    {
      size: 'S',
      cells: [
        { low: 84, high: 87 },
        { low: 66, high: 69 },
      ],
    },
    {
      size: 'M',
      cells: [
        { low: 88, high: 92 },
        { low: 70, high: 74 },
      ],
    },
  ],
};
const VARIANTS = ['S', 'M'].map((size): ClientVariant => ({
  id: size,
  options: ['Red', size],
  available: true,
  imageId: null,
  priceKey: 'one',
})) as [ClientVariant, ...ClientVariant[]];

const LABELS = {
  open: 'Size guide',
  close: 'Close',
  unit: 'Unit',
  units: { cm: 'cm', in: 'inches' },
  find: 'Find your size',
  findHelp: 'Type what you know.',
  fits: { S: 'Your size is S.', M: 'Your size is M.' },
  none: 'No size fits.',
  choose: { S: 'Choose size S', M: 'Choose size M' },
};

const Chosen = () => <output>{useProduct().selected.options.join(' ')}</output>;
const page = (sizeOption: number | null = 1) => (
  <ProductProvider variants={VARIANTS} initialVariantId="S" initialMediaId={null} formId="form">
    <SizeGuide chart={chart} chartUnit="cm" sizeOption={sizeOption} labels={LABELS}>
      <p>How to measure</p>
    </SizeGuide>
    <Chosen />
  </ProductProvider>
);
const open = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Size guide' }));
  return within(screen.getByRole('dialog', { name: 'Size guide' }));
};
const type = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
const answer = () => screen.getByText((_, element) => element?.getAttribute('role') === 'status');

likeABrowser();

describe('the size guide', () => {
  it('is a button on the server, and shows the chart once opened', () => {
    expect(renderToString(page())).not.toContain('<table');
    render(page());
    const guide = open();
    expect(guide.getAllByRole('rowheader').map(({ textContent }) => textContent)).toEqual([
      'S',
      'M',
    ]);
    expect(guide.getByRole('cell', { name: '88–92' })).toBeDefined();
    expect(guide.getByText('How to measure')).toBeDefined();
  });

  it('shows the chart in inches and reads what is typed in them', () => {
    render(page());
    const guide = open();
    fireEvent.click(guide.getByRole('radio', { name: 'inches' }));
    expect(guide.getByRole('cell', { name: '34.5–36' })).toBeDefined();
    type('Bust', '35');
    expect(answer().textContent).toBe('Your size is M.');
  });

  it('finds the size that fits all that was measured, and the page takes it', () => {
    render(page());
    open();
    expect(answer().textContent).toBe('');
    type('Bust', '86');
    expect(answer().textContent).toBe('Your size is S.');
    type('Waist', '70,5');
    expect(answer().textContent).toBe('Your size is M.');
    fireEvent.click(screen.getByRole('button', { name: 'Choose size M' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Red M')).toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads the digits of the page, and passes over what is no length', () => {
    render(page());
    open();
    type('Bust', '۸۶');
    expect(answer().textContent).toBe('Your size is S.');
    type('Bust', 'tall');
    expect(answer().textContent).toBe('');
  });

  it('says so when no size fits', () => {
    render(page());
    open();
    type('Bust', '140');
    expect(answer().textContent).toBe('No size fits.');
    expect(screen.queryByRole('button', { name: /^Choose size/u })).toBeNull();
  });

  it('offers no choice for a product without sizes', () => {
    render(page(null));
    open();
    type('Bust', '86');
    expect(answer().textContent).toBe('Your size is S.');
    expect(screen.queryByRole('button', { name: /^Choose size/u })).toBeNull();
  });
});
