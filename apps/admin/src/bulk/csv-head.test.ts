import { describe, expect, it } from 'vitest';

import { csvHeadOf, exampleOf, firstRecords } from './csv-head.ts';

describe('the first rows of a CSV file (P6.10.2)', () => {
  it('are read with quotes, line breaks and a byte order mark', () => {
    expect(firstRecords('\ufeffA,"B ""x"""\r\n1,"two\nlines"\n\n3,4', 9, true)).toEqual([
      ['A', 'B "x"'],
      ['1', 'two\nlines'],
      ['3', '4'],
    ]);
  });

  it('end where they were asked to, and without a record that was cut', () => {
    expect(firstRecords('a\nb\nc\n', 2, true)).toEqual([['a'], ['b']]);
    expect(firstRecords('a,b\nc,d', 9, false)).toEqual([['a', 'b']]);
  });

  it('give an example of each column', async () => {
    const head = await csvHeadOf(new File([`A,B,C\n,${'x'.repeat(70)},\n1,,\n`], 'a.csv'));
    expect(head.header).toEqual(['A', 'B', 'C']);
    expect([0, 1, 2].map((column) => exampleOf(head, column))).toEqual([
      '1',
      `${'x'.repeat(60)}…`,
      '',
    ]);
  });
});
