import { describe, expect, it } from 'vitest';

import { ORDER } from '../../test/fake-api.ts';
import { chosenUnits, refundableOf, unitsOf } from './units.ts';

describe('the units of a dialog (P4.9.4)', () => {
  it.each([
    ['', 0],
    [' 2 ', 2],
    ['3', 3],
    ['4', null],
    ['-1', null],
    ['1.5', null],
    ['two', null],
    ['0x1', null],
    ['1e0', null],
  ])('reads %j within three', (text, units) => {
    expect(unitsOf(text, 3)).toBe(units);
  });

  it('chooses the lines with units, and names those that are wrong', () => {
    const [line] = ORDER.lines;
    if (line === undefined) throw new Error('No line');
    const other = { ...line, id: 'ol_other', refundedQuantity: 1 };
    const choose = (first: string, second: string) =>
      chosenUnits([line, other], { [line.id]: first, [other.id]: second }, refundableOf);

    expect(choose('0', '1')).toEqual({ ok: true, lines: [{ lineId: other.id, quantity: 1 }] });
    expect(choose('2', '2')).toEqual({ ok: false, wrong: [other.id] });
  });
});
