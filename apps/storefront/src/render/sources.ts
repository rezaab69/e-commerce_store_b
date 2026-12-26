// The custom data of a page's product or collection, as the settings that show it read it (CAT-010;
// storefront §5, rule 6): each value with the words a reader of the store's language is shown.
import { createFormatters, type Formatters } from '@sb/i18n';
import type { SourceData } from '@sb/theme-sdk/document';

import type { StorefrontMetafield } from './resources.ts';

function textOf({ type, value }: StorefrontMetafield, formatters: Formatters): string {
  if (type === 'number' && typeof value === 'number') return formatters.number(value);
  // A day of the calendar, the same wherever it is read.
  if (type === 'date') return formatters.date(new Date(`${String(value)}T00:00:00Z`));
  return String(value);
}

export function sourcesOf(
  metafields: readonly StorefrontMetafield[],
  locale: string,
): ReadonlyMap<string, SourceData> {
  const formatters = createFormatters({ locale, timeZone: 'UTC' });
  return new Map(
    metafields.map((field) => {
      const { key, type, value, image } = field;
      return [key, { type, value, image, text: textOf(field, formatters) }] as const;
    }),
  );
}
