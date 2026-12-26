// Chooses one of the store's pages or blogs (UX §5 "Pickers"), for a menu item, a link or a theme's setting.
import { ResourcePicker } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, blogsQuery, pagesQuery } from '../api.ts';
import { useDebounced } from '../lists/use-debounced.ts';

export function ContentPicker({
  api,
  storeId,
  kind,
  open,
  onOpenChange,
  onConfirm,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly kind: 'page' | 'blog';
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: (chosen: {
    readonly id: string;
    readonly title: string;
    readonly handle: string;
  }) => void;
}): JSX.Element {
  const t = useTranslations('admin.contentPicker');
  const [q, setQ] = useState('');
  const words = useDebounced(q.trim());
  const pages = useQuery({
    // A hundred by title: the search finds the others.
    ...pagesQuery(api, storeId, {
      limit: 100,
      sort: 'title',
      ...(words === '' ? {} : { q: words }),
    }),
    enabled: open && kind === 'page',
  });
  const blogs = useQuery({ ...blogsQuery(api, storeId), enabled: open && kind === 'blog' });
  const items =
    kind === 'page'
      ? (pages.data?.data ?? []).map(({ id, title, handle, publishedAt }) => ({
          id,
          title,
          handle,
          description: publishedAt === null ? t('hidden') : t('visible'),
        }))
      : (blogs.data?.data ?? [])
          .filter(({ title }) => title.toLowerCase().includes(words.toLowerCase()))
          .map(({ id, title, handle }) => ({ id, title, handle, description: `/blogs/${handle}` }));
  return (
    <ResourcePicker
      open={open}
      onOpenChange={(next) => {
        if (!next) setQ('');
        onOpenChange(next);
      }}
      title={t(`title.${kind}`)}
      labels={{
        search: t('search'),
        confirm: () => t('confirm'),
        cancel: t('cancel'),
        empty: words === '' ? t(`empty.${kind}`) : t('noMatch'),
        loading: t('loading'),
        loadMore: t('loading'),
      }}
      search={q}
      onSearchChange={setQ}
      items={items.map(({ id, title, description }) => ({
        id,
        title,
        description,
        disabled: false,
      }))}
      loading={(kind === 'page' ? pages : blogs).isPending}
      hasMore={false}
      onLoadMore={() => undefined}
      multiple={false}
      layout="list"
      onConfirm={([id]) => {
        const chosen = items.find((item) => item.id === id);
        if (chosen !== undefined) {
          onConfirm({ id: chosen.id, title: chosen.title, handle: chosen.handle });
        }
        setQ('');
      }}
    />
  );
}
