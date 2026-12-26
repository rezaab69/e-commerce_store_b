// Choosing records by searching them (UX §5 "Pickers") where a name says enough: segments, customers.
import { ResourcePicker } from '@sb/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import { useDebounced } from '../lists/use-debounced.ts';

export interface PickedRecord {
  readonly id: string;
  readonly title: string;
}

export interface RecordPickerProps {
  /** Of the search's answers, beside what was typed. */
  readonly queryKey: readonly unknown[];
  readonly load: (
    query: { readonly q?: string; readonly cursor?: string },
    signal: AbortSignal,
  ) => Promise<{
    readonly data: readonly (PickedRecord & { readonly description: string })[];
    readonly page: { readonly nextCursor: string | null };
  }>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  /** Records already chosen: shown as such and not offered again. */
  readonly chosen: ReadonlySet<string>;
  readonly onConfirm: (records: readonly PickedRecord[]) => void;
  /** Several by default. */
  readonly multiple?: boolean;
}

export function RecordPicker({
  queryKey,
  load,
  open,
  onOpenChange,
  title,
  chosen,
  onConfirm,
  multiple = true,
}: RecordPickerProps): JSX.Element {
  const t = useTranslations('admin.recordPicker');
  const [q, setQ] = useState('');
  const debounced = useDebounced(q.trim());
  const pages = useInfiniteQuery({
    queryKey: [...queryKey, debounced],
    queryFn: ({ pageParam, signal }) =>
      load(
        {
          ...(debounced === '' ? {} : { q: debounced }),
          ...(pageParam === null ? {} : { cursor: pageParam }),
        },
        signal,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: ({ page }) => page.nextCursor,
    enabled: open,
  });
  const records = pages.data?.pages.flatMap(({ data }) => data) ?? [];
  return (
    <ResourcePicker
      open={open}
      onOpenChange={(next) => {
        if (!next) setQ('');
        onOpenChange(next);
      }}
      title={title}
      labels={{
        search: t('search'),
        confirm: () => title,
        cancel: t('cancel'),
        empty: debounced === '' ? t('empty') : t('noMatch'),
        loading: t('loading'),
        loadMore: t('loadMore'),
      }}
      search={q}
      onSearchChange={setQ}
      items={records.map((record) => ({
        id: record.id,
        title: record.title,
        description: chosen.has(record.id) ? t('alreadyAdded') : record.description,
        disabled: chosen.has(record.id),
      }))}
      loading={pages.isPending || pages.isFetchingNextPage}
      hasMore={pages.hasNextPage}
      onLoadMore={() => void pages.fetchNextPage()}
      multiple={multiple}
      layout="list"
      onConfirm={(ids) => {
        onConfirm(
          records
            .filter(({ id }) => ids.includes(id))
            .map(({ id, title: name }) => ({ id, title: name })),
        );
        setQ('');
      }}
    />
  );
}
