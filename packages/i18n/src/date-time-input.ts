// A date and time as a `datetime-local` field holds them (`2026-12-24T18:00`), read and written in
// a store's time zone rather than the browser's (NFR-I18N-03).

const FIELD_LENGTH = '2026-12-24T18:00'.length;
const DAY_MS = 24 * 60 * 60 * 1_000;

const formats = new Map<string, Intl.DateTimeFormat>();

function formatOf(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formats.set(timeZone, format);
  }
  return format;
}

/** The field's text for an instant: the wall clock in `timeZone`, to the minute. */
export function dateTimeInputOf(value: Date, timeZone: string): string {
  const parts = formatOf(timeZone).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  const date = `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
  return `${date}T${part('hour')}:${part('minute')}`;
}

/** The field's text read as if it were UTC, in milliseconds. */
function asUtc(text: string): number {
  return Date.parse(`${text}:00.000Z`);
}

/**
 * The instant at which the clocks of `timeZone` show `text`; `null` when it is no date and time. A
 * time that comes twice, as clocks go back, is the first of the two; one that is skipped, as they
 * go forward, is as much later as they move.
 */
export function parseDateTimeInput(text: string, timeZone: string): Date | null {
  if (text.length !== FIELD_LENGTH) return null;
  const wall = asUtc(text);
  // Written back, only a date and time in the field's own form is the same: a day that does not
  // exist rolls over to another, or is no date at all.
  if (Number.isNaN(wall) || !new Date(wall).toISOString().startsWith(text)) return null;
  // The zone's offset on either side of any change that day.
  const candidates = [wall - DAY_MS, wall + DAY_MS].map((near) => {
    const offset = asUtc(dateTimeInputOf(new Date(near), timeZone)) - near;
    return new Date(wall - offset);
  });
  const shown = candidates.filter((instant) => dateTimeInputOf(instant, timeZone) === text);
  const times = (shown.length > 0 ? shown : candidates).map((instant) => instant.getTime());
  return new Date(shown.length > 0 ? Math.min(...times) : Math.max(...times));
}
