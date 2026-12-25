// The rules of redirects (CNT-004). An old address is kept as shoppers read it, decoded, in lower
// case, without a query and without a slash at its end, so that every way of writing it finds the
// same redirect. Where it leads is a path of the store or an HTTPS address, never a script.

const PATH_MAX_LENGTH = 1_024;
// eslint-disable-next-line no-control-regex -- a path may hold none
const CONTROL = /[\u0000-\u001f\u007f]/;

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    // A `%` that begins no escape stands for itself.
    return path;
  }
}

/** The part of a web address after its host; anything else as it is. */
function pathOf(address: string): string {
  return /^https?:\/\//i.test(address) && URL.canParse(address)
    ? new URL(address).pathname
    : address;
}

/** An old address as it is stored and looked up; `null` for what is no path, and for the home page. */
export function oldAddress(address: string): string | null {
  const [path = ''] = pathOf(address.trim()).split(/[?#]/, 1);
  const read = decoded(path).normalize('NFC').toLowerCase();
  if (!read.startsWith('/') || read.startsWith('//') || read.includes('\\') || CONTROL.test(read)) {
    return null;
  }
  const trimmed = read.replace(/\/+$/, '');
  return trimmed === '' || trimmed.length > PATH_MAX_LENGTH ? null : trimmed;
}

/** Where an old address may lead, as it is stored; `null` for what a shopper may not be sent to. */
export function newAddress(address: string): string | null {
  const text = address.trim();
  if (text === '' || text.length > PATH_MAX_LENGTH || CONTROL.test(text) || text.includes('\\')) {
    return null;
  }
  if (text.startsWith('/')) return text.startsWith('//') ? null : text;
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  return url.protocol === 'https:' && url.username === '' && url.password === '' ? text : null;
}

export interface RedirectPair {
  readonly from: string;
  readonly to: string;
}

export type RedirectProblem = 'invalid_from' | 'invalid_to' | 'leads_to_itself';

/** A redirect as it is stored, or what is wrong with it. */
export function redirectOf(from: string, to: string): RedirectPair | RedirectProblem {
  const old = oldAddress(from);
  if (old === null) return 'invalid_from';
  const next = newAddress(to);
  if (next === null) return 'invalid_to';
  return oldAddress(next) === old && next.startsWith('/')
    ? 'leads_to_itself'
    : { from: old, to: next };
}

export const REDIRECT_PROBLEMS: Readonly<Record<RedirectProblem, string>> = {
  invalid_from: 'The old address must be a path of the store, such as /old-page.',
  invalid_to: 'The new address must be a path of the store or an https address.',
  leads_to_itself: 'It would lead to itself.',
};

/**
 * The cells of a CSV file's rows, each with the line it begins on. Quoted cells may hold commas,
 * line breaks and doubled quotes; a semicolon parts cells as well, as spreadsheets of many
 * countries write it, when the first line has no comma.
 */
export function csvRows(text: string): { readonly line: number; readonly cells: string[] }[] {
  const input = text.replace(/^\u{feff}/u, '').replaceAll(/\r\n?/g, '\n');
  const [first = ''] = input.split('\n', 1);
  const separator = !first.includes(',') && first.includes(';') ? ';' : ',';
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let began = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((value) => value.trim() !== '')) rows.push({ line: began, cells });
    cells = [];
    cell = '';
  };
  for (let index = 0; index < input.length; index += 1) {
    const char = input.charAt(index);
    if (char === '\n') line += 1;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (input.charAt(index + 1) === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (char === separator) {
      cells.push(cell);
      cell = '';
    } else if (char === '\n') {
      endRow();
      began = line;
    } else cell += char;
  }
  endRow();
  return rows;
}
