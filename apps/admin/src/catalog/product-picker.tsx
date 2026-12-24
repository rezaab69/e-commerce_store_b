import { ResourcePicker } from '@sb/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, ProductSummary } from '../api.ts';
import { useDebounced } from '../lists/use-debounced.ts';

const PAGE_SIZE = 25;

export interface ProductPickerProps {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  /** Products already chosen: shown as such and not offered again. */
  readonly chosen: ReadonlySet<string>;
  readonly onConfirm: (products: readonly ProductSummary[]) => void;
  /** One product, as a link or a setting chooses it; several by default. */
  readonly multiple?: boolean;
  /** Only the products shoppers can see. */
  readonly visibleOnly?: boolean;
  /** The confirm button's text in place of "Add products". */
  readonly confirmLabel?: string;
}

/** Choose products by searching the catalog (UX §10 "Resource picker"). */
export function ProductPicker({
  api,
  storeId,
  open,
  onOpenChange,
  title,
  chosen,
  onConfirm,
  multiple = true,
  visibleOnly = false,
  confirmLabel,
}: ProductPickerProps): JSX.Element {
  const t = useTranslations('admin.products.picker');
  const tProducts = useTranslations('admin.products');
  const [q, setQ] = useState('');
  const debounced = useDebounced(q.trim());
  const pages = useInfiniteQuery({
    queryKey: ['stores', storeId, 'products', 'picker', debounced, visibleOnly] as const,
    queryFn: ({ pageParam, signal }) =>
      api.listProducts(
        {
          params: { storeId },
          query: {
            limit: PAGE_SIZE,
            sort: 'title',
            expand: undefined,
            ...(debounced === '' ? {} : { q: debounced }),
            ...(visibleOnly ? { status: 'active' as const } : {}),
            ...(pageParam === null ? {} : { cursor: pageParam }),
          },
        },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.page.nextCursor,
    enabled: open,
  });
  const products = pages.data?.pages.flatMap((page) => page.data) ?? [];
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
      items={products.map((product) => ({
        id: product.id,
        title: product.title,
        description: chosen.has(product.id)
          ? t('alreadyAdded')
          : tProducts(`statuses.${product.status}`),
        ...(product.featuredMedia?.image
          ? { thumbnailUrl: product.featuredMedia.image.thumbnailUrl }
          : {}),
        disabled: chosen.has(product.id),
      }))}
      loading={pages.isPending || pages.isFetchingNextPage}
      hasMore={pages.hasNextPage}
      onLoadMore={() => void pages.fetchNextPage()}
      multiple={multiple}
      layout="list"
      onConfirm={(ids) => {
        const byId = new Map(products.map((product) => [product.id, product]));
        onConfirm(ids.flatMap((id) => byId.get(id) ?? []));
        setQ('');
      }}
    />
  );
}
