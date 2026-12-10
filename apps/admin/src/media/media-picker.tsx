// The media picker (MED-003, P2.6.5): every image field of the admin chooses from the library
// through it, and can upload to it on the spot; images that finish uploading join the selection.
import { MEDIA_CONTENT_TYPES } from '@sb/contracts';
import { buttonVariants, cn, ResourcePicker } from '@sb/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { CheckIcon, CircleAlertIcon, LoaderCircleIcon, UploadIcon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, Media } from '../api.ts';
import { messageKeyOf, useDescribeFailure } from '../errors.ts';
import { useDebounced } from '../lists/use-debounced.ts';
import { type Upload, useMediaUploads } from './upload.ts';

const ACCEPT = MEDIA_CONTENT_TYPES.join(',');

/** A file field that looks like a button; keyboard focus shows on the button. */
export function UploadButton({
  label,
  multiple = true,
  onFiles,
  disabled = false,
}: {
  readonly label: string;
  readonly multiple?: boolean;
  readonly onFiles: (files: readonly File[]) => void;
  readonly disabled?: boolean;
}): JSX.Element {
  const id = useId();
  return (
    <span>
      <input
        id={id}
        type="file"
        accept={ACCEPT}
        multiple={multiple}
        disabled={disabled}
        className="peer sr-only"
        onChange={(event) => {
          const input = event.currentTarget;
          const files = [...(input.files ?? [])];
          // The same files can be chosen again.
          input.value = '';
          if (files.length > 0) onFiles(files);
        }}
      />
      <label
        htmlFor={id}
        className={cn(
          buttonVariants({ variant: 'secondary' }),
          'cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-focus peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
        )}
      >
        <UploadIcon aria-hidden />
        {label}
      </label>
    </span>
  );
}

/** What became of each file: uploading, being inspected, ready, or why not. */
export function UploadList({
  uploads,
}: {
  readonly uploads: readonly Upload[];
}): JSX.Element | null {
  const t = useTranslations('admin.media.uploads');
  const describeFailure = useDescribeFailure();
  if (uploads.length === 0) return null;
  return (
    <ul aria-label={t('title')} aria-live="polite" className="flex flex-col gap-1 text-sm">
      {uploads.map(({ key, filename, state }) => (
        <li key={key} className="flex items-center gap-2">
          {state.phase === 'ready' ? (
            <CheckIcon aria-hidden className="size-4 text-success" />
          ) : state.phase === 'uploading' || state.phase === 'processing' ? (
            <LoaderCircleIcon
              aria-hidden
              className="size-4 animate-spin motion-reduce:animate-none"
            />
          ) : (
            <CircleAlertIcon aria-hidden className="size-4 text-danger" />
          )}
          <span className="truncate font-medium">{filename}</span>
          <span className="text-fg-muted">
            {state.phase === 'refused'
              ? t(`refused.${messageKeyOf(state.reason)}`)
              : state.phase === 'failed'
                ? typeof state.error === 'string'
                  ? t('rejected')
                  : describeFailure(state.error)
                : t(state.phase)}
          </span>
        </li>
      ))}
    </ul>
  );
}

const PAGE_SIZE = 24;

/**
 * Chooses images of the library: several in order, or one. Only ready images can be chosen; files
 * uploaded here join the choice once they are ready.
 */
export function MediaPicker({
  api,
  storeId,
  open,
  onOpenChange,
  multiple,
  title,
  confirmLabel,
  initialSelected = [],
  onConfirm,
  canUpload,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly multiple: boolean;
  readonly title: string;
  readonly confirmLabel: (count: number) => string;
  readonly initialSelected?: readonly string[];
  /**
   * The chosen media in the order chosen, and what the picker knows of them: media chosen before
   * may not be on the pages it loaded.
   */
  readonly onConfirm: (ids: readonly string[], known: ReadonlyMap<string, Media>) => void;
  readonly canUpload: boolean;
}): JSX.Element {
  const t = useTranslations('admin.media.picker');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<readonly string[]>(initialSelected);
  const [known, setKnown] = useState<ReadonlyMap<string, Media>>(() => new Map());
  // Each opening starts from what is chosen now; the parent opens the picker, not the picker itself.
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      setSelected(initialSelected);
      setSearch('');
    }
  }
  const q = useDebounced(search.trim());
  const list = useInfiniteQuery({
    queryKey: ['stores', storeId, 'media', 'picker', q] as const,
    queryFn: ({ pageParam, signal }) =>
      api.listMedia(
        {
          params: { storeId },
          query: {
            limit: PAGE_SIZE,
            sort: '-createdAt',
            status: 'ready',
            ...(q === '' ? {} : { q }),
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        },
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    enabled: open,
  });
  const { uploads, upload, clear } = useMediaUploads(api, storeId, (media) => {
    setKnown((current) => new Map(current).set(media.id, media));
    setSelected((current) => (multiple ? [...current, media.id] : [media.id]));
  });
  const items = list.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <ResourcePicker
      open={open}
      onOpenChange={(next) => {
        if (!next) clear();
        onOpenChange(next);
      }}
      title={title}
      description={t('description')}
      labels={{
        search: t('search'),
        confirm: confirmLabel,
        cancel: t('cancel'),
        empty: q === '' ? t('empty') : t('noMatch'),
        loading: t('loading'),
        loadMore: t('loadMore'),
      }}
      search={search}
      onSearchChange={setSearch}
      items={items.map((media) => ({
        id: media.id,
        title: media.filename,
        ...(media.alt === null ? {} : { description: media.alt }),
        thumbnailUrl: media.image?.thumbnailUrl ?? null,
      }))}
      loading={list.isFetching}
      hasMore={list.hasNextPage}
      onLoadMore={() => void list.fetchNextPage()}
      multiple={multiple}
      initialSelected={initialSelected}
      selected={selected}
      onSelectedChange={setSelected}
      layout="grid"
      onConfirm={(ids) => {
        onConfirm(ids, new Map([...known, ...items.map((media) => [media.id, media] as const)]));
      }}
      extra={
        canUpload ? (
          <div className="flex flex-col gap-2">
            <UploadButton label={t('upload')} multiple={multiple} onFiles={upload} />
            <UploadList uploads={uploads} />
          </div>
        ) : undefined
      }
    />
  );
}
