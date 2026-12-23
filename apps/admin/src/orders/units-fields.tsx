import { TextField } from '@sb/ui';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { Order } from '../api.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';

/** How many of each line, in fields named `units.<line>`. */
export function UnitsFields({
  legend,
  lines,
  maxOf,
}: {
  readonly legend: string;
  readonly lines: Order['lines'];
  readonly maxOf: (line: Order['lines'][number]) => number;
}): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const formatters = useStoreFormatters();
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      {lines.map((line) => (
        <TextField
          key={line.id}
          name={`units.${line.id}`}
          inputMode="numeric"
          autoComplete="off"
          label={
            line.variantTitle === ''
              ? line.title
              : t('lineOfVariant', { title: line.title, variant: line.variantTitle })
          }
          description={t('unitsOf', { count: formatters.number(maxOf(line)) })}
        />
      ))}
    </fieldset>
  );
}
