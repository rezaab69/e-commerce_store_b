// CSV as RFC 4180 writes it (P2.7.2): records of comma-separated fields, ended by CRLF or LF;
// a field in double quotes may hold commas, line breaks and doubled quotes. `CsvReader` takes the
// text in chunks of any size, as it streams from storage, and returns each complete record with
// the line it starts on, for the error report. A byte-order mark at the start and blank lines are
// skipped. Fields and records have limits, so a hostile file cannot fill the worker's memory.

/** A record of the file, and the line it starts on (1 for the first). */
export interface CsvRow {
  readonly line: number;
  readonly fields: readonly string[];
}

/** The file is not CSV, at `line`. */
export class CsvError extends Error {
  readonly line: number;

  constructor(message: string, line: number) {
    super(message);
    this.name = 'CsvError';
    this.line = line;
  }
}

export interface CsvLimits {
  /** The longest field, in UTF-16 code units. */
  readonly maxFieldLength?: number;
  /** The most fields in a record. */
  readonly maxFields?: number;
}

const BOM = '﻿';

type State = 'start' | 'unquoted' | 'quoted' | 'quote';

export class CsvReader {
  readonly #maxFieldLength: number;
  readonly #maxFields: number;
  #state: State = 'start';
  #field = '';
  #fields: string[] = [];
  #quoted = false;
  #line = 1;
  #recordLine = 1;
  #atStart = true;
  #pendingCr = false;
  #crInQuotes = false;

  constructor(limits: CsvLimits = {}) {
    this.#maxFieldLength = limits.maxFieldLength ?? 65_536;
    this.#maxFields = limits.maxFields ?? 256;
  }

  /** The records `chunk` completes. */
  push(chunk: string): CsvRow[] {
    const rows: CsvRow[] = [];
    for (const character of chunk) {
      if (this.#atStart) {
        this.#atStart = false;
        if (character === BOM) continue;
      }
      if (this.#pendingCr) {
        this.#pendingCr = false;
        if (character === '\n') continue;
      }
      this.#read(character, rows);
    }
    return rows;
  }

  /** The last record, when the text does not end with a line break. */
  end(): CsvRow[] {
    if (this.#state === 'quoted') {
      throw new CsvError('A quoted field is never closed', this.#recordLine);
    }
    const rows: CsvRow[] = [];
    if (this.#state !== 'start' || this.#fields.length > 0 || this.#quoted) this.#endRecord(rows);
    return rows;
  }

  #read(character: string, rows: CsvRow[]): void {
    switch (this.#state) {
      case 'start':
      case 'unquoted':
        if (character === ',') this.#endField();
        else if (character === '\n') this.#endRecord(rows);
        else if (character === '\r') {
          this.#endRecord(rows);
          this.#pendingCr = true;
        } else if (character === '"') {
          if (this.#state === 'unquoted') {
            throw new CsvError('A quote inside a field that is not quoted', this.#line);
          }
          this.#state = 'quoted';
          this.#quoted = true;
        } else {
          this.#append(character);
          this.#state = 'unquoted';
        }
        return;
      case 'quoted':
        if (character === '"') {
          this.#state = 'quote';
          this.#crInQuotes = false;
          return;
        }
        // A line break inside quotes is part of the field, and moves the line count on.
        if (character === '\r' || (character === '\n' && !this.#crInQuotes)) this.#line += 1;
        this.#crInQuotes = character === '\r';
        this.#append(character);
        return;
      case 'quote':
        if (character === '"') {
          this.#append('"');
          this.#state = 'quoted';
        } else if (character === ',') this.#endField();
        else if (character === '\n') this.#endRecord(rows);
        else if (character === '\r') {
          this.#endRecord(rows);
          this.#pendingCr = true;
        } else throw new CsvError('Text after the closing quote of a field', this.#line);
        return;
    }
  }

  #append(character: string): void {
    if (this.#field.length >= this.#maxFieldLength) {
      throw new CsvError('A field is longer than allowed', this.#line);
    }
    this.#field += character;
  }

  #endField(): void {
    if (this.#fields.length >= this.#maxFields) {
      throw new CsvError('A record has more fields than allowed', this.#line);
    }
    this.#fields.push(this.#field);
    this.#field = '';
    this.#state = 'start';
  }

  #endRecord(rows: CsvRow[]): void {
    this.#endField();
    const blank = !this.#quoted && this.#fields.length === 1 && this.#fields[0] === '';
    if (!blank) rows.push({ line: this.#recordLine, fields: this.#fields });
    this.#fields = [];
    this.#quoted = false;
    this.#line += 1;
    this.#recordLine = this.#line;
  }
}

function needsQuotes(field: string, alone: boolean): boolean {
  return (
    field.includes(',') ||
    field.includes('"') ||
    field.includes('\n') ||
    field.includes('\r') ||
    field.startsWith(BOM) ||
    (alone && field === '')
  );
}

/** One record as CSV, ended by CRLF. */
export function csvRecord(fields: readonly string[]): string {
  const alone = fields.length === 1;
  return `${fields
    .map((field) => (needsQuotes(field, alone) ? `"${field.replaceAll('"', '""')}"` : field))
    .join(',')}\r\n`;
}
