// The first rows of a CSV file, read in the browser (P6.10.2): enough to tell where the file comes
// from and to show what its columns hold. The worker reads the whole file; nothing is judged here.

/** Enough for the header and a few rows, whose descriptions may be long. */
const HEAD_BYTES = 256 * 1024;
const SAMPLE_ROWS = 20;

export interface CsvHead {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/** The complete records at the start of `text`, at most `count`. */
export function firstRecords(text: string, count: number, isWhole: boolean): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  const input = text.replace(/^\u{feff}/u, '');
  for (let at = 0; at < input.length; at += 1) {
    const character = input[at];
    if (quoted) {
      if (character !== '"') field += character ?? '';
      else if (input[at + 1] === '"') {
        field += '"';
        at += 1;
      } else quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === ',') {
      record.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && input[at + 1] === '\n') at += 1;
      if (field !== '' || record.length > 0) records.push([...record, field]);
      [record, field] = [[], ''];
      if (records.length === count) return records;
    } else field += character ?? '';
  }
  // The end of a part of a file is not the end of its record.
  if (isWhole && (field !== '' || record.length > 0)) records.push([...record, field]);
  return records;
}

export async function csvHeadOf(file: Blob): Promise<CsvHead> {
  const text = await file.slice(0, HEAD_BYTES).text();
  const [header = [], ...rows] = firstRecords(text, SAMPLE_ROWS + 1, file.size <= HEAD_BYTES);
  return { header, rows };
}

/** The first thing a column says, for the merchant to recognize it by. */
export function exampleOf({ rows }: CsvHead, column: number): string {
  const text = rows.map((row) => row[column]?.trim() ?? '').find((cell) => cell !== '') ?? '';
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}
