import { describe, expect, it } from 'vitest';

import { changedPlaces, touches } from './rebase.ts';

describe('where two documents differ (P5.4.6)', () => {
  it('names the smallest places, a list as one', () => {
    const before = { a: { x: 1, y: { z: [1, 2] } }, 'b/c': 'old', gone: {} };
    const after = { a: { x: 1, y: { z: [2, 1] } }, 'b/c': 'new', added: null };
    expect(changedPlaces(before, after).toSorted()).toEqual(['/a/y/z', '/added', '/b~1c', '/gone']);
    expect(changedPlaces(before, structuredClone(before))).toEqual([]);
    expect(changedPlaces([{ a: 1, b: 2 }], [{ b: 2, a: 1 }])).toEqual([]);
    expect(changedPlaces([{ a: 1 }], [{ b: 1 }])).toEqual(['']);
  });
});

describe('a patch and the places someone else changed', () => {
  it.each([
    ['/sections/hero/name', true],
    ['/sections/hero', true],
    ['/sections/hero/settings/a', false],
    ['/sections/hero/name/0', true],
    ['/sections/her', false],
    ['/order/1', true],
  ])('%s: %s', (path, expected) => {
    const places = ['/sections/hero/name', '/order'];
    expect(touches([{ op: 'add', path, value: 1 }], places)).toBe(expected);
    expect(touches([{ op: 'move', from: path, path: '/elsewhere' }], places)).toBe(expected);
  });

  it('meets everything when the whole document is another', () => {
    expect(touches([{ op: 'remove', path: '/a' }], [''])).toBe(true);
    expect(touches([{ op: 'remove', path: '/a' }], [])).toBe(false);
  });
});
