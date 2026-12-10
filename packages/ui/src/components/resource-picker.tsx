// The picker of every resource (UX §5 "Pickers"): a dialog with a search field and a list of
// choices, one or several, confirmed at once. Products, collections and media share it; the admin
// supplies what to list and searches the API.
import { type JSX, type ReactNode, useId, useState } from 'react';

import { cn } from '../cn.ts';
import { Button } from './button.tsx';
import { Checkbox } from './checkbox.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './dialog.tsx';
import { Input, Label } from './input.tsx';
import { Skeleton } from './skeleton.tsx';

export interface PickerItem {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  /** A square image for the grid layout; `null` when there is none yet. */
  readonly thumbnailUrl?: string | null;
  readonly disabled?: boolean;
}

export interface ResourcePickerLabels {
  readonly search: string;
  /** "Add 3 products": what confirming does with the selection. */
  readonly confirm: (count: number) => string;
  readonly cancel: string;
  readonly empty: string;
  readonly loading: string;
  readonly loadMore: string;
}

export interface ResourcePickerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  readonly description?: string;
  readonly labels: ResourcePickerLabels;
  readonly search: string;
  readonly onSearchChange: (search: string) => void;
  readonly items: readonly PickerItem[];
  readonly loading: boolean;
  readonly hasMore?: boolean;
  readonly onLoadMore?: () => void;
  /** Several at once (checkboxes) or one (radio buttons). */
  readonly multiple: boolean;
  /** Chosen when the dialog opens. */
  readonly initialSelected?: readonly string[];
  /** The selection, when the caller holds it, as when uploads join it as they finish. */
  readonly selected?: readonly string[];
  readonly onSelectedChange?: (ids: readonly string[]) => void;
  /** The identifiers in the order they were chosen. */
  readonly onConfirm: (ids: readonly string[]) => void;
  readonly layout?: 'list' | 'grid';
  /** More controls below the list, such as an upload button. */
  readonly extra?: ReactNode;
}

export function ResourcePicker({
  open,
  onOpenChange,
  title,
  description,
  labels,
  search,
  onSearchChange,
  items,
  loading,
  hasMore = false,
  onLoadMore,
  multiple,
  initialSelected = [],
  selected: controlled,
  onSelectedChange,
  onConfirm,
  layout = 'list',
  extra,
}: ResourcePickerProps): JSX.Element {
  const searchId = useId();
  const nameId = useId();
  const [own, setOwn] = useState<readonly string[]>(initialSelected);
  const selected = controlled ?? own;
  const setSelected = (ids: readonly string[]) => {
    if (onSelectedChange === undefined) setOwn(ids);
    else onSelectedChange(ids);
  };
  // Each opening starts from what was chosen before.
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) setOwn(initialSelected);
  }

  const toggle = (id: string, checked: boolean) => {
    if (!multiple) {
      setSelected(checked ? [id] : []);
      return;
    }
    setSelected(
      checked
        ? [...selected.filter((each) => each !== id), id]
        : selected.filter((each) => each !== id),
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        closeLabel={labels.cancel}
        className="flex max-h-[90dvh] flex-col sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description === undefined ? null : <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={searchId}>{labels.search}</Label>
          <Input
            id={searchId}
            type="search"
            value={search}
            autoComplete="off"
            onChange={(event) => {
              onSearchChange(event.target.value);
            }}
          />
        </div>
        <div className="-mx-1 min-h-40 flex-1 overflow-y-auto px-1" aria-busy={loading}>
          {loading && items.length === 0 ? (
            <div role="status" aria-label={labels.loading} className="flex flex-col gap-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm text-fg-muted">{labels.empty}</p>
          ) : (
            <fieldset>
              <legend className="sr-only">{title}</legend>
              <ul
                className={cn(
                  layout === 'grid'
                    ? 'grid grid-cols-2 gap-2 sm:grid-cols-4'
                    : 'flex flex-col divide-y divide-border',
                )}
              >
                {items.map((item) => {
                  const checked = selected.includes(item.id);
                  const control = multiple ? (
                    <Checkbox
                      checked={checked}
                      disabled={item.disabled}
                      onChange={(event) => {
                        toggle(item.id, event.target.checked);
                      }}
                    />
                  ) : (
                    <input
                      type="radio"
                      name={nameId}
                      className="size-4 accent-accent pointer-coarse:size-5"
                      checked={checked}
                      disabled={item.disabled}
                      onChange={(event) => {
                        toggle(item.id, event.target.checked);
                      }}
                    />
                  );
                  return (
                    <li key={item.id}>
                      <label
                        className={cn(
                          'flex cursor-pointer gap-3 rounded-md p-2 hover:bg-surface-sunken has-checked:bg-surface-sunken',
                          layout === 'grid' ? 'flex-col' : 'min-h-11 items-center',
                          item.disabled === true && 'cursor-not-allowed opacity-50',
                        )}
                      >
                        {layout === 'grid' ? (
                          <span className="relative block aspect-square overflow-hidden rounded-md bg-surface-sunken">
                            {item.thumbnailUrl === null ||
                            item.thumbnailUrl === undefined ? null : (
                              <img
                                src={item.thumbnailUrl}
                                alt=""
                                width={320}
                                height={320}
                                loading="lazy"
                                className="size-full object-cover"
                              />
                            )}
                            <span className="absolute start-2 top-2">{control}</span>
                          </span>
                        ) : (
                          control
                        )}
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate text-sm font-medium">{item.title}</span>
                          {item.description === undefined ? null : (
                            <span className="truncate text-xs text-fg-muted">
                              {item.description}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {hasMore && onLoadMore !== undefined ? (
                <div className="mt-3 flex justify-center">
                  <Button type="button" variant="secondary" disabled={loading} onClick={onLoadMore}>
                    {labels.loadMore}
                  </Button>
                </div>
              ) : null}
            </fieldset>
          )}
        </div>
        {extra}
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {labels.cancel}
          </Button>
          <Button
            type="button"
            disabled={selected.length === 0 && initialSelected.length === 0}
            onClick={() => {
              onConfirm(selected);
              onOpenChange(false);
            }}
          >
            {labels.confirm(selected.length)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
