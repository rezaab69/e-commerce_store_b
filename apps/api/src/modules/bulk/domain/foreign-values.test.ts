import { describe, expect, it } from 'vitest';

import {
  commaList,
  decimalText,
  foreignCell,
  gramsText,
  imageAddress,
  paragraphs,
  plainName,
  quantityOf,
  unique,
} from './foreign-values.ts';

describe('an amount of another platform', () => {
  it.each([
    ['19.99', '19.99'],
    ['19.9900', '19.99'],
    ['50.00', '50'],
    ['0', '0'],
    ['.5', '0.5'],
    ['12,50', '12.5'],
    ['1,250', '1250'],
    ['1,234.5', '1234.5'],
    ['1.234,50', '1234.5'],
    ['1.234.567', '1234567'],
    ['1 234,50', '1234.5'],
    ['۱۲٬۵۰۰', '12500'],
    ['٣٫٥', '3.5'],
    // Refused later, as it is.
    ['$5', '$5'],
    ['-5', '-5'],
    ['', ''],
  ])('%j is %j', (raw, text) => {
    expect(decimalText(raw)).toBe(text);
  });

  it.each([
    ['150000', '1500000'],
    ['0', '0'],
    ['12.5', '125'],
    ['12.34', '123.4'],
    ['1,500', '15000'],
  ])('%j toman are %j rials', (raw, text) => {
    expect(decimalText(raw, 'toman')).toBe(text);
  });
});

describe('other values', () => {
  it('has quantities of whole pieces, none below zero', () => {
    expect(['12', '-3', '2.7', '۵', '', 'many'].map(quantityOf)).toEqual([12, 0, 2, 5, null, null]);
  });

  it('has weights in grams', () => {
    expect(gramsText('.5', 'weightLb')).toBe('227');
    expect(gramsText('1,2', 'weightKg')).toBe('1200');
    expect(gramsText('heavy', 'weightKg')).toBe('heavy');
  });

  it('has lists, names, paragraphs and addresses', () => {
    expect(commaList('Places\\, People, Cities, ')).toEqual(['Places, People', 'Cities']);
    expect(unique(['A', 'b', 'a'])).toEqual(['A', 'b']);
    expect(plainName('Home &amp; Garden')).toBe('Home & Garden');
    expect(paragraphs('one\ntwo\n\nthree')).toBe('<p>one<br>two</p><p>three</p>');
    expect(paragraphs('<div>a\n\nb</div>')).toBe('<div>a\n\nb</div>');
    expect(imageAddress(' https://a.example/x y.jpg ')).toBe('https://a.example/x%20y.jpg');
  });

  it('takes off the apostrophe before a number or a formula, and no other', () => {
    expect(["'0912", "'+98 21", "'=1+1", "'tis"].map(foreignCell)).toEqual([
      '0912',
      '+98 21',
      '=1+1',
      "'tis",
    ]);
  });
});
