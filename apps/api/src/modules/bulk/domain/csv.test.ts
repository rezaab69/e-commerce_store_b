import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { CsvError, CsvReader, csvRecord, type CsvRow } from './csv.ts';

function readAll(text: string, chunkSizes: readonly number[] = [text.length]): CsvRow[] {
  const reader = new CsvReader();
  const rows: CsvRow[] = [];
  let at = 0;
  for (const size of chunkSizes) {
    rows.push(...reader.push(text.slice(at, at + size)));
    at += size;
  }
  rows.push(...reader.push(text.slice(at)), ...reader.end());
  return rows;
}

const fieldsOf = (text: string) => readAll(text).map(({ fields }) => fields);

describe('reading CSV (RFC 4180)', () => {
  it('reads records of fields, with the line each starts on', () => {
    expect(readAll('a,b,c\n1,2,3\n')).toEqual([
      { line: 1, fields: ['a', 'b', 'c'] },
      { line: 2, fields: ['1', '2', '3'] },
    ]);
  });

  it('reads quoted fields: commas, doubled quotes and line breaks inside', () => {
    expect(readAll('"a,b","say ""hi""","two\r\nlines"\r\nnext,"",x\n')).toEqual([
      { line: 1, fields: ['a,b', 'say "hi"', 'two\r\nlines'] },
      { line: 3, fields: ['next', '', 'x'] },
    ]);
  });

  it('takes CRLF, LF or none at the end; drops a byte-order mark; skips blank lines', () => {
    expect(fieldsOf('﻿a,b\r\n\r\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(fieldsOf('\n\nx\n\n')).toEqual([['x']]);
    expect(fieldsOf('')).toEqual([]);
  });

  it('keeps empty fields and spaces as they are', () => {
    expect(fieldsOf(',, a ,\n')).toEqual([['', '', ' a ', '']]);
  });

  it('refuses a quote inside an unquoted field, text after a closing quote, and an open quote', () => {
    for (const [text, line] of [
      ['ok\nab"c,d\n', 2],
      ['"ab"c,d\n', 1],
      ['a,"never closed\n\n', 1],
    ] as const) {
      expect(() => readAll(text), text).toThrow(CsvError);
      try {
        readAll(text);
      } catch (error) {
        expect((error as CsvError).line, text).toBe(line);
      }
    }
  });

  it('refuses a field or a record over its limit', () => {
    const reader = new CsvReader({ maxFieldLength: 5, maxFields: 3 });
    expect(() => reader.push('abcdef\n')).toThrow(CsvError);
    expect(() => new CsvReader({ maxFields: 3 }).push('a,b,c,d\n')).toThrow(CsvError);
    expect(() => new CsvReader({ maxFieldLength: 5 }).push('"abc\n\ndef"')).toThrow(CsvError);
  });

  it('reads the same records however the text is split into chunks (property)', () => {
    const text = '﻿h1,"h,2"\r\n"a ""q""","multi\nline"\n\nlast,"x"';
    const whole = readAll(text);
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 6 }), { maxLength: 30 }), (sizes) => {
        expect(readAll(text, sizes)).toEqual(whole);
      }),
    );
  });
});

describe('writing CSV', () => {
  it('quotes only what needs it', () => {
    expect(csvRecord(['plain', 'a,b', 'say "hi"', 'two\nlines', ' pad ', ''])).toBe(
      'plain,"a,b","say ""hi""","two\nlines", pad ,\r\n',
    );
  });

  it('writes a record of one empty field so that it is not a blank line', () => {
    expect(csvRecord([''])).toBe('""\r\n');
    expect(fieldsOf(csvRecord(['']))).toEqual([['']]);
  });

  it('reads back what it wrote, in any chunks (property)', () => {
    const field = fc.string({ unit: fc.constantFrom('a', 'é', ',', '"', '\n', '\r', ' ', '﻿') });
    fc.assert(
      fc.property(
        fc.array(fc.array(field, { minLength: 1, maxLength: 5 }), { maxLength: 8 }),
        fc.array(fc.integer({ min: 0, max: 7 }), { maxLength: 20 }),
        (records, sizes) => {
          const text = records.map((fields) => csvRecord(fields)).join('');
          expect(readAll(text, sizes).map(({ fields }) => fields)).toEqual(records);
        },
      ),
    );
  });
});
