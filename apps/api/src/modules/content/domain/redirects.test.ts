import { describe, expect, it } from 'vitest';

import { csvRows, newAddress, oldAddress, redirectOf } from './redirects.ts';

describe('an old address (CNT-004)', () => {
  it.each([
    ['/Products/Lamp', '/products/lamp'],
    [' /products/lamp/ ', '/products/lamp'],
    ['/products/lamp?color=red#top', '/products/lamp'],
    ['/products/%D9%82%D9%85%D9%8A%D8%B5', '/products/قميص'],
    ['https://old.example/shop/item.html?id=4', '/shop/item.html'],
    ['/100%', '/100%'],
  ])('%j is kept as %j', (address, kept) => {
    expect(oldAddress(address)).toBe(kept);
  });

  it.each(['', '/', '///', 'products/lamp', '//evil.example', '/a\\b', '/a%00b', 'javascript:x'])(
    '%j is none',
    (address) => {
      expect(oldAddress(address)).toBeNull();
    },
  );
});

describe('where it leads', () => {
  it.each(['/products/new?ref=old', '/', 'https://shop.example/x'])('may be %j', (address) => {
    expect(newAddress(address)).toBe(address);
  });

  it.each([
    '',
    'http://shop.example/',
    '//evil.example',
    '/\\evil.example',
    'javascript:alert(1)',
    'https://user:secret@shop.example/',
    'mailto:a@b.example',
  ])('may not be %j', (address) => {
    expect(newAddress(address)).toBeNull();
  });

  it('is another address than the old one', () => {
    expect(redirectOf('/A/', '/a?x=1')).toBe('leads_to_itself');
    expect(redirectOf('a', '/b')).toBe('invalid_from');
    expect(redirectOf('/a', 'b')).toBe('invalid_to');
    expect(redirectOf('/a', 'https://shop.example/a')).toEqual({
      from: '/a',
      to: 'https://shop.example/a',
    });
  });
});

describe('a CSV file of redirects', () => {
  it('has rows of cells, with the line each begins on', () => {
    expect(csvRows('\u{feff}from,to\r\n/a,"/b, c"\n\n"/d\ne",/f\n/g,"say ""hi"""')).toEqual([
      { line: 1, cells: ['from', 'to'] },
      { line: 2, cells: ['/a', '/b, c'] },
      { line: 4, cells: ['/d\ne', '/f'] },
      { line: 6, cells: ['/g', 'say "hi"'] },
    ]);
  });

  it('may part its cells with semicolons', () => {
    expect(csvRows('/a;/b\n/c;/d')).toEqual([
      { line: 1, cells: ['/a', '/b'] },
      { line: 2, cells: ['/c', '/d'] },
    ]);
    expect(csvRows('')).toEqual([]);
  });
});
