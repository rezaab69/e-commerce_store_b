// The saved views of a list (P8.7.5): the team's names for a search, filters and a sort. A view
// opens as the list's address, which the page reads as it reads any other.
import { SAVED_VIEW_NAME_MAX } from '@sb/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Form,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import { type AdminApi, type MeStore, type SavedView, savedViewsQuery } from '../api.ts';
import { problemMeta, useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { isSameView, viewQueryOf } from './view-query.ts';

export function SavedViews({
  api,
  store,
  list,
  search,
  onOpen,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly list: SavedView['list'];
  /** The list's address as it is now. */
  readonly search: object;
  readonly onOpen: (query: Readonly<Record<string, string>>) => void;
}): JSX.Element | null {
  const t = useTranslations('admin.lists.views');
  const views = useQuery(savedViewsQuery(api, store.id, list));
  const [shown, setShown] = useState<'save' | 'manage' | null>(null);
  const query = viewQueryOf(search);
  const known = views.data?.data ?? [];
  const isKnown = known.some((view) => isSameView(view.query, query));
  const canSave = views.isSuccess && Object.keys(query).length > 0 && !isKnown;
  if (known.length === 0 && !canSave) return null;
  const close = () => {
    setShown(null);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {known.length === 0 ? null : (
        <ul aria-label={t('title')} className="flex flex-wrap gap-2">
          {known.map((view) => {
            const isOpen = isSameView(view.query, query);
            return (
              <li key={view.id}>
                <Button
                  variant={isOpen ? 'primary' : 'secondary'}
                  size="sm"
                  aria-pressed={isOpen}
                  onClick={() => {
                    onOpen(isOpen ? {} : view.query);
                  }}
                >
                  {view.name}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {canSave ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setShown('save');
          }}
        >
          {t('save')}
        </Button>
      ) : null}
      {known.some(({ deletable }) => deletable) ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setShown('manage');
          }}
        >
          {t('manage')}
        </Button>
      ) : null}
      {shown === 'save' ? (
        <SaveView api={api} store={store} list={list} query={query} onClose={close} />
      ) : null}
      {shown === 'manage' ? (
        <ManageViews api={api} store={store} list={list} views={known} onClose={close} />
      ) : null}
    </div>
  );
}

interface ViewProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly list: SavedView['list'];
  readonly onClose: () => void;
}

function SaveView({
  api,
  store,
  list,
  query,
  onClose,
}: ViewProps & { readonly query: Record<string, string> }): JSX.Element {
  const t = useTranslations('admin.lists.views');
  const formId = useId();
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.lists.views.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<{ readonly name: string }>({ defaultValues: { name: '' } });
  const save = useMutation({
    mutationFn: ({ name }: { readonly name: string }) =>
      api.createSavedView({ params: { storeId: store.id }, body: { list, name, query } }),
    meta: { failures: 'local' },
    onSuccess: async ({ name }) => {
      toast({ title: t('saved', { name }), tone: 'success' });
      onClose();
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'saved-views'] });
    },
    onError: (error) => {
      if (problemMeta(error, 'reason') === 'name_taken') {
        form.setError('name', { type: 'name_taken' }, { shouldFocus: true });
        return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <FormDialog
      title={t('saveTitle')}
      description={t('saveHelp')}
      error={undefined}
      formId={formId}
      saving={save.isPending}
      saveLabel={t('save')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit(({ name }) => {
            if (name.trim() === '') form.setError('name', { type: 'required' });
            else save.mutate({ name: name.trim() });
          })(event)
        }
      >
        <TextField name="name" label={t('name')} maxLength={SAVED_VIEW_NAME_MAX} />
      </Form>
    </FormDialog>
  );
}

function ManageViews({
  api,
  store,
  views,
  onClose,
}: ViewProps & { readonly views: readonly SavedView[] }): JSX.Element {
  const t = useTranslations('admin.lists.views');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const remove = useMutation({
    mutationFn: ({ id }: SavedView) =>
      api.deleteSavedView({ params: { storeId: store.id, savedViewId: id } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      if (views.length === 1) onClose();
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'saved-views'] });
    },
    onError: (error) => {
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('manageTitle')}</DialogTitle>
          <DialogDescription>{t('manageHelp')}</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col divide-y divide-border">
          {views.map((view) => (
            <li key={view.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 break-words">{view.name}</span>
              {view.deletable ? (
                <Button
                  variant="danger-outline"
                  size="sm"
                  aria-label={t('deleteNamed', { name: view.name })}
                  disabled={remove.isPending}
                  onClick={() => {
                    remove.mutate(view);
                  }}
                >
                  {t('delete')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
