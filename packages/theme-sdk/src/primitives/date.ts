// Dates in the store's language and time zone (NFR-I18N-03). Themes never format one themselves.
import { renderContext } from './context.ts';

/** The calendar date of an instant, such as an article's `publishedAt`. */
export function formatDate(instant: string): string {
  return renderContext().formatters.date(new Date(instant), 'long');
}
