// A theme's history (THM-008, THM-019; P5.4.3): what was published, the unpublished changes a
// restore replaced, and versions saved under a name. Restoring puts a revision into the theme's
// unpublished changes; nothing is lost by it, so it is not asked about.
import {
  Badge,
  Banner,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  LoadingState,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore, ThemeInstance } from '../api.ts';
import { useDescribeFailure } from '../errors.ts';
import { useFormattersOf } from '../stores/use-store-formatters.ts';

const PAGE_SIZE = 20;

export function HistoryDialog({
  api,
  store,
  theme,
  editable,
  onRestored,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly theme: Pick<ThemeInstance, 'id' | 'name' | 'role'>;
  readonly editable: boolean;
  readonly onRestored: (instance: ThemeInstance) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.themes.history');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const labelId = useId();
  const formatters = useFormattersOf(api, store.id);
  const params = { storeId: store.id, themeId: theme.id };
  const history = useInfiniteQuery({
    queryKey: ['stores', store.id, 'themes', theme.id, 'revisions'],
    staleTime: 0,
    queryFn: ({ pageParam, signal }) =>
      api.listThemeRevisions(
        {
          params,
          query: { limit: PAGE_SIZE, ...(pageParam === null ? {} : { cursor: pageParam }) },
        },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: ({ page }) => page.nextCursor,
  });
  const restore = useMutation({
    mutationFn: (revisionId: string) =>
      api.restoreThemeRevision({ params: { ...params, revisionId } }),
    meta: { failures: 'local' },
    onSuccess: (instance) => {
      toast({ title: t('restored'), description: t('restoredDescription'), tone: 'success' });
      onClose();
      onRestored(instance);
    },
    onError: (error) => {
      toast({ title: t('restoreFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const [label, setLabel] = useState('');
  const save = useMutation({
    mutationFn: () => api.createThemeRevision({ params, body: { label: label.trim() } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setLabel('');
      toast({ title: t('saved'), tone: 'success' });
      await history.refetch();
    },
    onError: (error) => {
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const revisions = history.data?.pages.flatMap(({ data }) => data) ?? [];
  // What shoppers see now is the last publish of the published theme.
  const live =
    theme.role === 'published' ? revisions.find(({ kind }) => kind === 'publish')?.id : undefined;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !restore.isPending) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('title', { name: theme.name })}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        {editable ? (
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (label.trim() !== '') save.mutate();
            }}
          >
            <Label htmlFor={labelId}>{t('saveLabel')}</Label>
            <div className="flex gap-2">
              <Input
                id={labelId}
                autoComplete="off"
                maxLength={80}
                aria-describedby={`${labelId}-hint`}
                value={label}
                onChange={(event) => {
                  setLabel(event.target.value);
                }}
              />
              <Button
                type="submit"
                variant="secondary"
                disabled={save.isPending || label.trim() === ''}
              >
                {t('save')}
              </Button>
            </div>
            <p id={`${labelId}-hint`} className="text-xs text-fg-muted">
              {t('saveHint')}
            </p>
          </form>
        ) : null}
        {history.isPending ? (
          <LoadingState label={t('loading')}>
            <Skeleton className="h-24 w-full" />
          </LoadingState>
        ) : history.isError ? (
          <Banner
            tone="danger"
            title={t('failed')}
            description={describeFailure(history.error)}
            action={
              <Button variant="secondary" onClick={() => void history.refetch()}>
                {t('retry')}
              </Button>
            }
          />
        ) : revisions.length === 0 ? (
          <p className="text-sm">{t('empty')}</p>
        ) : (
          <ol
            aria-label={t('title', { name: theme.name })}
            className="flex flex-col divide-y divide-border rounded-md border border-border bg-surface-raised"
          >
            {revisions.map(({ id, kind, label: name, createdBy, createdAt }) => {
              const when = formatters.dateTime(new Date(createdAt), 'short');
              const by = createdBy?.name ?? null;
              return (
                <li key={id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <div className="text-sm">
                    <p className="flex items-center gap-2 font-medium">
                      {name ?? when}
                      {id === live ? <Badge tone="success">{t('live')}</Badge> : null}
                    </p>
                    {name === null ? null : <p>{when}</p>}
                    <p className="text-fg-muted">
                      {by === null ? t(`kinds.${kind}`) : t(`kindsBy.${kind}`, { name: by })}
                    </p>
                  </div>
                  {editable ? (
                    <Button
                      variant="secondary"
                      disabled={restore.isPending}
                      aria-label={t('restoreOf', { when: name ?? when })}
                      onClick={() => {
                        restore.mutate(id);
                      }}
                    >
                      {t('restore')}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
        {history.hasNextPage ? (
          <Button
            variant="secondary"
            disabled={history.isFetchingNextPage}
            onClick={() => void history.fetchNextPage()}
          >
            {t('older')}
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
