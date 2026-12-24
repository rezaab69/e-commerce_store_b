import { ResourcePicker } from '@sb/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, Collection } from '../api.ts';
import { useDebounced } from '../lists/use-debounced.ts';

const PAGE_SIZE = 25;

export interface CollectionPickerProps {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  /** Collections already chosen: shown as such and not offered again. */
  readonly chosen: ReadonlySet<string>;
  readonly onConfirm: (collections: readonly Collection[]) => void;
  /** Several collections, as a list setting chooses them; one by default. */
  readonly multiple?: boolean;
  /** Only the collections shoppers can see may be chosen. */
  readonly visibleOnly?: boolean;
  readonly confirmLabel?: string;
}

/** Choose collections by searching them (UX §5 "Pickers"), as `ProductPicker` chooses products. */
export function CollectionPicker({
  api,
  storeId,
  open,
  onOpenChange,
  title,
  chosen,
  onConfirm,
  multiple = false,
  visibleOnly = false,
  confirmLabel,
}: CollectionPickerProps): JSX.Element {
  const t = useTranslations('admin.collections.picker');
  const tCollections = useTranslations('admin.collections');
  const [q, setQ] = useState('');
  const debounced = useDebounced(q.trim());
  const pages = useInfiniteQuery({
    queryKey: ['stores', storeId, 'collections', 'picker', debounced] as const,
    queryFn: ({ pageParam, signal }) =>
      api.listCollections(
        {
          params: { storeId },
          query: {
            limit: PAGE_SIZE,
            sort: 'title',
            ...(debounced === '' ? {} : { q: debounced }),
            ...(pageParam === null ? {} : { cursor: pageParam }),
          },
        },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.page.nextCursor,
    enabled: open,
  });
  const collections = pages.data?.pages.flatMap((page) => page.data) ?? [];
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
        confirm: (count) => confirmLabel ?? t('confirm', { count }),
        cancel: t('cancel'),
        empty: debounced === '' ? t('empty') : t('noMatch'),
        loading: t('loading'),
        loadMore: t('loadMore'),
      }}
      search={q}
      onSearchChange={setQ}
      items={collections.map((collection) => ({
        id: collection.id,
        title: collection.title,
        description: chosen.has(collection.id)
          ? t('alreadyAdded')
          : collection.published
            ? tCollections('published')
            : tCollections('hidden'),
        ...(collection.image?.image ? { thumbnailUrl: collection.image.image.thumbnailUrl } : {}),
        disabled: chosen.has(collection.id) || (visibleOnly && !collection.published),
      }))}
      loading={pages.isPending || pages.isFetchingNextPage}
      hasMore={pages.hasNextPage}
      onLoadMore={() => void pages.fetchNextPage()}
      multiple={multiple}
      layout="list"
      onConfirm={(ids) => {
        const byId = new Map(collections.map((collection) => [collection.id, collection]));
        onConfirm(ids.flatMap((id) => byId.get(id) ?? []));
        setQ('');
      }}
    />
  );
}
