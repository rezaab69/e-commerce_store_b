import { ApiError } from '@sb/api-client';
import { MEDIA_ALT_MAX_LENGTH, MEDIA_STATUSES, SEARCH_MAX_LENGTH } from '@sb/contracts';
import {
  Badge,
  type BadgeTone,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Label,
  LoadingState,
  PageHeader,
  Pagination,
  Skeleton,
  Textarea,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ImageIcon, ImagesIcon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';
import { z } from 'zod';

import { type AdminApi, type Media, mediaListQuery, type MeStore } from '../../../../../api.ts';
import { messageKeyOf, problemCodeOf, useDescribeFailure } from '../../../../../errors.ts';
import {
  type ActiveFilter,
  ChoiceFilter,
  FilterChips,
  SearchBox,
} from '../../../../../lists/filters.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../lists/pages.ts';
import { UploadButton, UploadList } from '../../../../../media/media-picker.tsx';
import { useMediaUploads } from '../../../../../media/upload.ts';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

const mediaSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  status: z.enum(MEDIA_STATUSES).optional().catch(undefined),
  ...cursorSearchFields,
});

/** The media library (MED-003, P2.6.5): every file of the store, uploaded and described here. */
export const Route = createFileRoute('/_app/stores/$storeId/content/media')({
  validateSearch: mediaSearch,
  component: MediaPage,
});

const PAGE_SIZE = 24;

const STATUS_TONES: Readonly<Record<(typeof MEDIA_STATUSES)[number], BadgeTone>> = {
  pending: 'neutral',
  processing: 'neutral',
  ready: 'success',
  failed: 'danger',
};

function MediaPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="media:read">
      <MediaLibrary />
    </RequirePermission>
  );
}

function MediaLibrary(): JSX.Element {
  const t = useTranslations('admin.media.library');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const uploads = useMediaUploads(api, store.id);
  const [open, setOpen] = useState<Media | null>(null);
  const media = useQuery(
    mediaListQuery(api, store.id, {
      limit: PAGE_SIZE,
      sort: undefined,
      ...(search.q === undefined ? {} : { q: search.q }),
      ...(search.status === undefined ? {} : { status: search.status }),
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  const filter = (change: Partial<z.output<typeof mediaSearch>>) => {
    void navigate({ search: (current) => firstPage({ ...current, ...change }) });
  };
  const filtered = search.q !== undefined || search.status !== undefined;
  const active: ActiveFilter[] =
    search.status === undefined
      ? []
      : [
          {
            key: 'status',
            label: t(`statuses.${search.status}`),
            onRemove: () => {
              filter({ status: undefined });
            },
          },
        ];
  const upload = can(store, 'media:write') ? (
    <UploadButton label={t('upload')} multiple onFiles={uploads.upload} />
  ) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('title')} description={t('description')} actions={upload ?? null} />
      <UploadList uploads={uploads.uploads} />
      <search className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <SearchBox
            label={t('search')}
            value={search.q ?? ''}
            onSearch={(q) => {
              filter({ q: q === '' ? undefined : q });
            }}
          />
          <ChoiceFilter
            label={t('status')}
            value={search.status}
            anyLabel={t('anyStatus')}
            options={MEDIA_STATUSES.map((status) => ({
              value: status,
              label: t(`statuses.${status}`),
            }))}
            onChange={(status) => {
              filter({ status });
            }}
          />
        </div>
        <FilterChips filters={active} />
      </search>
      {media.isPending ? (
        <LoadingState label={t('loading')}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="aspect-square w-full" />
            ))}
          </div>
        </LoadingState>
      ) : media.isError ? (
        <ListFailed error={media.error} retry={() => void media.refetch()} />
      ) : media.data.data.length === 0 ? (
        filtered ? (
          <EmptyState
            title={t('noMatchTitle')}
            description={t('noMatchDescription')}
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  void navigate({ search: {} });
                }}
              >
                {tLists('clearFilters')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<ImagesIcon aria-hidden />}
            title={t('emptyTitle')}
            description={t('emptyDescription')}
            action={upload}
          />
        )
      ) : (
        <>
          <ul
            className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6"
            aria-label={t('title')}
          >
            {media.data.data.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="flex w-full flex-col gap-2 rounded-md border border-border p-2 text-start hover:bg-surface-sunken focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  onClick={() => {
                    setOpen(item);
                  }}
                >
                  <span className="relative flex aspect-square items-center justify-center overflow-hidden rounded-sm bg-surface-sunken">
                    {item.image ? (
                      <img
                        src={item.image.thumbnailUrl}
                        alt=""
                        width={320}
                        height={320}
                        className="size-full object-cover"
                      />
                    ) : (
                      <ImageIcon aria-hidden className="size-6 text-fg-muted" />
                    )}
                  </span>
                  <span className="truncate text-sm font-medium">{item.filename}</span>
                  <span className="flex flex-wrap gap-1">
                    {item.status === 'ready' ? null : (
                      <Badge tone={STATUS_TONES[item.status]}>{t(`statuses.${item.status}`)}</Badge>
                    )}
                    {item.status === 'ready' && item.alt === null ? (
                      <Badge tone="warning">{t('noAlt')}</Badge>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={media.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = media.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
      {open === null ? null : (
        <MediaDetails
          key={open.id}
          api={api}
          store={store}
          media={open}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </div>
  );
}

function sizeOf(bytes: number, locale: string): string {
  const [unit, value] =
    bytes >= 1_000_000
      ? (['megabyte', bytes / 1_000_000] as const)
      : (['kilobyte', bytes / 1_000] as const);
  return new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: 1 }).format(
    value,
  );
}

/** One file: its details, its alternative text and its deletion (MED-003). */
function MediaDetails({
  api,
  store,
  media,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly media: Media;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.media.library');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const locale = useLocale();
  const formatters = useStoreFormatters();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const altId = useId();
  const editable = can(store, 'media:write');
  const [alt, setAlt] = useState(media.alt ?? '');
  const [version, setVersion] = useState(media.version);
  const [deleting, setDeleting] = useState<'ask' | { readonly uses: number } | null>(null);
  const params = { storeId: store.id, mediaId: media.id };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'media'] });
  const save = useMutation({
    mutationFn: () =>
      api.updateMedia({
        params,
        body: { alt: alt.trim() === '' ? null : alt.trim() },
        expectedVersion: version,
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      setVersion(saved.version);
      toast({ title: t('saved'), tone: 'success' });
      await refresh();
    },
    onError: (error) => {
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const remove = useMutation({
    mutationFn: (confirm: boolean) =>
      api.deleteMedia({
        params,
        query: { confirm: confirm ? 'true' : 'false' },
        expectedVersion: version,
      }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setDeleting(null);
      onClose();
      toast({ title: t('deleted', { filename: media.filename }), tone: 'success' });
      await refresh();
    },
    onError: (error) => {
      const uses =
        error instanceof ApiError &&
        problemCodeOf(error) === 'conflict' &&
        error.problem?.meta.reason === 'in_use'
          ? Number(error.problem.meta.uses ?? 0)
          : null;
      if (uses !== null) {
        setDeleting({ uses });
        return;
      }
      setDeleting(null);
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        closeLabel={tDialog('close')}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle className="truncate">{media.filename}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <span className="flex aspect-square items-center justify-center overflow-hidden rounded-md bg-surface-sunken">
            {media.image ? (
              <img
                src={media.image.sizes.at(-1)?.url ?? media.image.thumbnailUrl}
                srcSet={media.image.sizes
                  .map(({ width, url }) => `${url} ${String(width)}w`)
                  .join(', ')}
                sizes="(min-width: 640px) 20rem, 90vw"
                alt={alt}
                width={media.width ?? undefined}
                height={media.height ?? undefined}
                className="size-full object-contain"
              />
            ) : (
              <ImageIcon aria-hidden className="size-8 text-fg-muted" />
            )}
          </span>
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-fg-muted">{t('statusLabel')}</dt>
              <dd>
                {t(`statuses.${media.status}`)}
                {media.failureReason === null
                  ? null
                  : ` — ${t(`failures.${messageKeyOf(media.failureReason)}`)}`}
              </dd>
              <dt className="text-fg-muted">{t('type')}</dt>
              <dd>{media.mimeType}</dd>
              <dt className="text-fg-muted">{t('size')}</dt>
              <dd>{sizeOf(media.byteSize, locale)}</dd>
              {media.width === null || media.height === null ? null : (
                <>
                  <dt className="text-fg-muted">{t('dimensions')}</dt>
                  <dd dir="ltr" className="text-start">
                    {t('pixels', { width: media.width, height: media.height })}
                  </dd>
                </>
              )}
              <dt className="text-fg-muted">{t('uploaded')}</dt>
              <dd>{formatters.dateTime(new Date(media.createdAt))}</dd>
            </dl>
            <div className="flex flex-col gap-1">
              <Label htmlFor={altId}>{t('alt')}</Label>
              <Textarea
                id={altId}
                rows={3}
                maxLength={MEDIA_ALT_MAX_LENGTH}
                value={alt}
                disabled={!editable || save.isPending}
                aria-describedby={`${altId}-help`}
                onChange={(event) => {
                  setAlt(event.target.value);
                }}
              />
              <p id={`${altId}-help`} className="text-sm text-fg-muted">
                {t('altHelp')}
              </p>
            </div>
          </div>
        </div>
        <DialogFooter className="sm:justify-between">
          {editable ? (
            <Button
              variant="secondary"
              onClick={() => {
                setDeleting('ask');
              }}
            >
              {t('delete')}
            </Button>
          ) : (
            <span />
          )}
          {editable ? (
            <Button
              disabled={save.isPending || alt === (media.alt ?? '')}
              onClick={() => {
                save.mutate();
              }}
            >
              {t('saveAlt')}
            </Button>
          ) : null}
        </DialogFooter>
        <ConfirmDialog
          open={deleting !== null}
          onOpenChange={(next) => {
            if (!next) setDeleting(null);
          }}
          title={t('deleteTitle', { filename: media.filename })}
          description={
            deleting !== null && deleting !== 'ask'
              ? t('deleteInUse', { count: deleting.uses })
              : t('deleteDescription')
          }
          confirmLabel={
            deleting !== null && deleting !== 'ask' ? t('deleteAnyway') : t('deleteConfirm')
          }
          cancelLabel={t('cancel')}
          closeLabel={tDialog('close')}
          tone="danger"
          pending={remove.isPending}
          onConfirm={() => {
            remove.mutate(deleting !== null && deleting !== 'ask');
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
