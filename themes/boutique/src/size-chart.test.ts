import { describe, expect, it } from 'vitest';

import {
  converted,
  measuredColumns,
  parseSizeChart,
  type SizeChart,
  sizeFor,
} from './size-chart.ts';

const chart = (text: string): SizeChart => {
  const parsed = parseSizeChart(text);
  if (parsed === null) throw new Error('no chart');
  return parsed;
};

const WOMEN = chart(
  ['Size | Bust | Waist | Note', 'S | 82-86 | 64–68 | Slim', 'M | 87-91 | 69–73 | Regular'].join(
    '\n',
  ),
);

describe('a size chart as a merchant types it', () => {
  it('has a heading, a size in each row, and measurements where cells are numbers', () => {
    expect(WOMEN).toEqual({
      corner: 'Size',
      columns: ['Bust', 'Waist', 'Note'],
      rows: [
        { size: 'S', cells: [{ low: 82, high: 86 }, { low: 64, high: 68 }, 'Slim'] },
        { size: 'M', cells: [{ low: 87, high: 91 }, { low: 69, high: 73 }, 'Regular'] },
      ],
    });
    expect(measuredColumns(WOMEN)).toEqual([0, 1]);
  });

  it('reads Persian and Arabic digits, decimals, and leaves out empty lines', () => {
    const persian = chart('سایز | دور سینه\n\n ۳۶ | ۸۲–۸۶ \n۳۸ | ٨٧٫٥\n');
    expect(persian.rows).toEqual([
      { size: '۳۶', cells: [{ low: 82, high: 86 }] },
      { size: '۳۸', cells: [{ low: 87.5, high: 87.5 }] },
    ]);
  });

  it('keeps as text what is no measurement, and rows with too few or too many cells', () => {
    const odd = chart('Size | Bust | Hips\nS | 86-82 | 1-2-3 | more\nM | about 90\nL | 9999 | -4');
    expect(odd.rows.map(({ cells }) => cells)).toEqual([
      ['86-82', '1-2-3'],
      ['about 90', ''],
      ['9999', '-4'],
    ]);
    expect(measuredColumns(odd)).toEqual([]);
  });

  it('is no chart without a heading of two columns and a row', () => {
    for (const text of [null, '', ' | ', 'Size | Bust', 'Size\nS']) {
      expect(parseSizeChart(text), String(text)).toBeNull();
    }
  });
});

describe('the size that fits', () => {
  it('is the first with room for every measurement given', () => {
    expect(sizeFor(WOMEN, [80, null, null])).toBe('S');
    expect(sizeFor(WOMEN, [86, 68, null])).toBe('S');
    expect(sizeFor(WOMEN, [84, 70, null])).toBe('M');
    expect(sizeFor(WOMEN, [86.5, null, null])).toBe('M');
  });

  it('is none for a shopper who gave nothing, or whom no size has room for', () => {
    expect(sizeFor(WOMEN, [null, null, null])).toBeNull();
    expect(sizeFor(WOMEN, [92, null, null])).toBeNull();
  });

  it('is found in the other unit too', () => {
    expect(converted(33, 'in', 'cm')).toBe(84);
    expect(converted(86, 'cm', 'in')).toBe(34);
    expect(converted(87, 'cm', 'in')).toBe(34.5);
    expect(converted(87, 'cm', 'cm')).toBe(87);
  });
});
