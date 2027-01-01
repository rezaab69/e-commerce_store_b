// A period of whole days in the store's time zone (ANL-001, DSC-006): the last days, as merchants ask
// for them most, or two days of their own.
import { Input } from '@sb/ui';
import { type JSX, useId } from 'react';
import { useTranslations } from 'use-intl';

import {
  type DateRangeSearch,
  Day,
  DEFAULT_DAYS,
  LAST_DAYS,
  rangeOfSearch,
} from './date-range-search.ts';
import { ChoiceFilter, FilterField, IN_FIELD } from './filters.tsx';

const CUSTOM = 'custom';

export function DateRangeFilter({
  search,
  today,
  onChange,
}: {
  readonly search: DateRangeSearch;
  readonly today: string;
  readonly onChange: (search: DateRangeSearch) => void;
}): JSX.Element {
  const t = useTranslations('admin.dateRange');
  const id = useId();
  const range = rangeOfSearch(search, today);
  const isCustom = search.from !== undefined && search.to !== undefined;
  const day = (field: 'from' | 'to') => (
    <FilterField id={`${id}-${field}`} label={t(field)}>
      <Input
        id={`${id}-${field}`}
        className={IN_FIELD}
        type="date"
        value={range[field]}
        max={field === 'from' ? range.to : today}
        min={field === 'to' ? range.from : undefined}
        onChange={(event) => {
          // A field that is being typed in is empty in between.
          if (Day.safeParse(event.target.value).success) {
            onChange({ ...range, [field]: event.target.value });
          }
        }}
      />
    </FilterField>
  );
  return (
    <>
      <ChoiceFilter
        label={t('period')}
        value={isCustom ? CUSTOM : (search.days ?? DEFAULT_DAYS)}
        options={[
          ...LAST_DAYS.map((days) => ({
            value: days,
            label: t('lastDays', { days: Number(days) }),
          })),
          { value: CUSTOM, label: t('custom') },
        ]}
        onChange={(choice) => {
          const days = LAST_DAYS.find((known) => known === choice);
          onChange(days === undefined ? range : { days });
        }}
      />
      {isCustom ? (
        <>
          {day('from')}
          {day('to')}
        </>
      ) : null}
    </>
  );
}
