// The filter bar of list pages (UX §5 "List page"): a search box, choices and the active filters as
// chips that remove them. Every control is labelled; the chips name what they remove.
import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@sb/ui';
import { XIcon } from 'lucide-react';
import { type JSX, useEffect, useEffectEvent, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { useDebounced } from './use-debounced.ts';

/** The choice that filters nothing; Radix's select takes no empty value. */
const ANY = 'any';

export function SearchBox({
  label,
  value,
  onSearch,
}: {
  readonly label: string;
  readonly value: string;
  readonly onSearch: (value: string) => void;
}): JSX.Element {
  const id = useId();
  const [text, setText] = useState(value);
  // A search changed elsewhere, such as by clearing the filters, replaces the text.
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setText(value);
  }
  const settled = useDebounced(text);
  const search = useEffectEvent((next: string) => {
    if (next !== value) onSearch(next);
  });
  useEffect(() => {
    search(settled.trim());
  }, [settled]);
  return (
    <div className="flex min-w-48 flex-1 flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="search"
        value={text}
        autoComplete="off"
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
    </div>
  );
}

export function ChoiceFilter<V extends string>({
  label,
  value,
  options,
  anyLabel,
  onChange,
}: {
  readonly label: string;
  readonly value: V | undefined;
  readonly options: readonly { readonly value: V; readonly label: string }[];
  /** The choice that filters nothing, such as "All statuses"; without it a value is required. */
  readonly anyLabel?: string;
  readonly onChange: (value: V | undefined) => void;
}): JSX.Element {
  const id = useId();
  return (
    <div className="flex min-w-40 flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value ?? ANY}
        onValueChange={(next) => {
          onChange(next === ANY ? undefined : (next as V));
        }}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {anyLabel === undefined ? null : <SelectItem value={ANY}>{anyLabel}</SelectItem>}
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export interface ActiveFilter {
  readonly key: string;
  /** What the chip shows: "Vendor: Acme". */
  readonly label: string;
  readonly onRemove: () => void;
}

export function FilterChips({
  filters,
}: {
  readonly filters: readonly ActiveFilter[];
}): JSX.Element | null {
  const t = useTranslations('admin.lists');
  if (filters.length === 0) return null;
  return (
    <ul aria-label={t('activeFilters')} className="flex flex-wrap gap-2">
      {filters.map((filter) => (
        <li key={filter.key}>
          <button
            type="button"
            className="inline-flex min-h-8 items-center gap-1 rounded-full border border-border-strong bg-surface-raised px-3 text-sm hover:bg-surface-sunken pointer-coarse:min-h-11"
            aria-label={t('removeFilter', { filter: filter.label })}
            onClick={filter.onRemove}
          >
            {filter.label}
            <XIcon aria-hidden className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}
