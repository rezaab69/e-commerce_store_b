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
import { SearchIcon, XIcon } from 'lucide-react';
import { type JSX, type ReactNode, useEffect, useEffectEvent, useId, useState } from 'react';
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
    <div className="relative min-w-52 flex-1">
      <Label htmlFor={id} className="sr-only">
        {label}
      </Label>
      <SearchIcon
        aria-hidden
        className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-fg-muted"
      />
      <Input
        id={id}
        type="search"
        className="border-border ps-9 shadow-sm hover:border-border-strong"
        // Repeats the label, which is read out and not shown.
        placeholder={label}
        value={text}
        autoComplete="off"
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
    </div>
  );
}

/** The look of a control inside a `FilterField`, which has the border and the focus ring. */
export const IN_FIELD =
  'h-full w-auto min-w-0 flex-1 rounded-[inherit] border-0 bg-transparent ps-1.5 font-medium shadow-none hover:border-0 focus-visible:ring-0 pointer-coarse:h-full';

/** A filter on one line: its label and its control in one frame. */
export function FilterField({
  id,
  label,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <div className="flex h-9 max-w-full min-w-0 items-center rounded-md border border-border bg-surface shadow-sm transition-[border-color,box-shadow] duration-(--sb-duration-fast) hover:border-border-strong has-focus-visible:border-accent has-focus-visible:ring-3 has-focus-visible:ring-accent/25 pointer-coarse:h-11 max-sm:min-w-40 max-sm:flex-1">
      <Label htmlFor={id} className="shrink-0 ps-3 font-normal text-fg-muted">
        {label}
      </Label>
      {children}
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
    <FilterField id={id} label={label}>
      <Select
        value={value ?? ANY}
        onValueChange={(next) => {
          onChange(next === ANY ? undefined : (next as V));
        }}
      >
        <SelectTrigger id={id} className={IN_FIELD}>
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
    </FilterField>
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
            className="inline-flex min-h-8 items-center gap-1 rounded-full bg-accent-soft px-3 text-xs font-medium text-on-accent-soft transition-colors duration-(--sb-duration-fast) hover:bg-accent hover:text-on-accent pointer-coarse:min-h-11"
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
