// The merchant's own fields of a product (CAT-010) as a shopper reads them: fabric, care, fit. And the
// one field the theme knows by its key: `size_chart`, a chart of that product's own.
import { formatDate, type StorefrontProduct } from '@sb/theme-sdk';

import { parseSizeChart, type SizeChart } from '../size-chart.ts';
import { t } from '../text.ts';

type Field = StorefrontProduct['metafields'][number];

const SIZE_CHART_FIELD = 'size_chart';

export interface Fact {
  readonly key: string;
  readonly name: string;
  readonly text: string;
}

/** In words; `null` for a kind of field that a line of text does not hold. */
function wordsOf({ type, value }: Field): string | null {
  if (typeof value === 'boolean') return t(value ? 'facts.yes' : 'facts.no');
  if (typeof value === 'number') return t('facts.number', { value });
  if (value.trim() === '') return null;
  // Noon in UTC is that day in nearly every time zone.
  if (type === 'date') return formatDate(`${value}T12:00:00Z`);
  return type === 'text' || type === 'multiline_text' ? value : null;
}

export function factsOf({ metafields }: Pick<StorefrontProduct, 'metafields'>): Fact[] {
  return metafields.flatMap((field) => {
    const text = field.key === SIZE_CHART_FIELD ? null : wordsOf(field);
    return text === null ? [] : [{ key: field.key, name: field.name, text }];
  });
}

/** The product's own chart, or the one its page has. */
export function chartOf(
  { metafields }: Pick<StorefrontProduct, 'metafields'>,
  shared: string | null,
): SizeChart | null {
  const own = metafields.find(({ key }) => key === SIZE_CHART_FIELD)?.value;
  return (typeof own === 'string' ? parseSizeChart(own) : null) ?? parseSizeChart(shared);
}
