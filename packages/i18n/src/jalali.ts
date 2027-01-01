// Days of the Persian calendar for fields that somebody types or picks a date in (NFR-I18N-03). What
// is stored stays an ISO day (`2027-01-01`); the calendar is the one of `Intl`, which dates are shown
// with, so that a field and the text beside it never differ by a day.

export interface JalaliDay {
  readonly year: number;
  /** From 1, Farvardin. */
  readonly month: number;
  readonly day: number;
}

const DAY_MS = 24 * 60 * 60 * 1_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;
/** What a year of the Persian calendar is behind the Gregorian one it begins in. */
const YEARS_BEHIND = 621;
const MONTHS = 12;
const LONG_MONTHS = 6;
const LONG_MONTH = 31;
const SHORT_MONTH = 30;

const persian = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', {
  timeZone: 'UTC',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

function partsOf(time: number): JalaliDay {
  const parts = new Map(persian.formatToParts(time).map(({ type, value }) => [type, value]));
  return {
    year: Number.parseInt(parts.get('year') ?? '', 10),
    month: Number(parts.get('month')),
    day: Number(parts.get('day')),
  };
}

const isoOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** The first day of a year, 20 to 22 March: the day the calendar itself says it is. */
function newYear(year: number): number {
  let time = Date.UTC(year + YEARS_BEHIND, 2, 19);
  while (partsOf(time).year < year) time += DAY_MS;
  return time;
}

/** Days of the year before a month begins. */
const daysBefore = (month: number): number =>
  Math.min(month - 1, LONG_MONTHS) * LONG_MONTH +
  Math.max(0, month - 1 - LONG_MONTHS) * SHORT_MONTH;

/** The Persian day of an ISO day; `null` for a text that is none. */
export function jalaliOf(iso: string): JalaliDay | null {
  if (!ISO_DAY.test(iso)) return null;
  const time = Date.parse(`${iso}T00:00:00Z`);
  // 30 February is no day, though some engines read it as one in March.
  return Number.isNaN(time) || isoOf(time) !== iso ? null : partsOf(time);
}

/** The ISO day of a Persian one; `null` when there is no such day, as 30 Esfand in most years. */
export function isoOfJalali({ year, month, day }: JalaliDay): string | null {
  const isPlausible =
    [year, month, day].every(Number.isInteger) &&
    year >= 1_000 &&
    year <= 2_000 &&
    month >= 1 &&
    month <= MONTHS &&
    day >= 1 &&
    day <= LONG_MONTH;
  if (!isPlausible) return null;
  const time = newYear(year) + (daysBefore(month) + day - 1) * DAY_MS;
  const found = partsOf(time);
  return found.year === year && found.month === month && found.day === day ? isoOf(time) : null;
}

/** 29 to 31. */
export function jalaliMonthLength(year: number, month: number): number {
  if (month <= LONG_MONTHS) return LONG_MONTH;
  if (month < MONTHS) return SHORT_MONTH;
  return isoOfJalali({ year, month, day: SHORT_MONTH }) === null ? SHORT_MONTH - 1 : SHORT_MONTH;
}

/** `۱۴۰۵/۱۰/۱۱`, as a field shows an ISO day; empty for none. */
export function jalaliInputOf(iso: string): string {
  const found = jalaliOf(iso);
  if (found === null) return '';
  const text = [
    String(found.year),
    String(found.month).padStart(2, '0'),
    String(found.day).padStart(2, '0'),
  ].join('/');
  return text.replace(/\d/gu, (digit) => String.fromCodePoint(0x06_f0 + Number(digit)));
}

/** The ISO day of what was typed, in Persian, Arabic or Latin digits; `null` when it is no day. */
export function parseJalaliInput(text: string): string | null {
  const latin = text
    .trim()
    .replace(/[۰-۹]/gu, (digit) => String((digit.codePointAt(0) ?? 0) - 0x06_f0))
    .replace(/[٠-٩]/gu, (digit) => String((digit.codePointAt(0) ?? 0) - 0x06_60));
  const match = /^(\d{4})[/.\-\s](\d{1,2})[/.\-\s](\d{1,2})$/u.exec(latin);
  return match === null
    ? null
    : isoOfJalali({ year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) });
}
