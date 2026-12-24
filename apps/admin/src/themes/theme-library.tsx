// The theme library (THM-009; P5.4.4): every theme of the store, and what can be done with each.
// Themes are added from the platform's catalog or by duplicating one; publishing another one takes
// the place of the one shoppers see, which stays here as a draft.
import { THEME_INSTANCE_NAME_MAX } from '@sb/contracts';
import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  LoadingState,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { EllipsisIcon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, type MeStore, themeCatalogQuery, type ThemeInstance } from '../api.ts';
import { problemCodeOf, useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';
import { PublishDialog } from './publish-dialog.tsx';

interface LibraryProps {
  readonly api: AdminApi;
  readonly store: MeStore;
}

type OpenDialog =
  | { readonly kind: 'add' }
  | { readonly kind: 'publish' | 'rename' | 'delete'; readonly theme: ThemeInstance };

/** Reads the library, and what is shown of its themes, again. */
function useRefreshThemes(store: MeStore): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'themes'] });
}

/** What went wrong with a change to the library, for its toast. */
function useDescribeChange(): (error: unknown) => string {
  const t = useTranslations('admin.themes');
  const describeFailure = useDescribeFailure();
  return (error) => {
    const code = problemCodeOf(error);
    if (code === 'plan_limit_exceeded') return t('tooManyThemes');
    return code === 'version_conflict' ? t('changedMeanwhile') : describeFailure(error);
  };
}

export function ThemeLibrary({
  api,
  store,
  themes,
}: LibraryProps & { readonly themes: readonly ThemeInstance[] }): JSX.Element {
  const t = useTranslations('admin.themes');
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const toast = useToast();
  const describe = useDescribeChange();
  const refresh = useRefreshThemes(store);
  const editable = can(store, 'themes:write');
  const duplicate = useMutation({
    mutationFn: (theme: ThemeInstance) =>
      api.duplicateTheme({
        params: { storeId: store.id, themeId: theme.id },
        body: {
          name: t('copyName', { name: theme.name }).slice(0, THEME_INSTANCE_NAME_MAX).trim(),
        },
      }),
    meta: { failures: 'local' },
    onSuccess: async ({ name }) => {
      toast({ title: t('duplicated', { name }), tone: 'success' });
      await refresh();
    },
    onError: (error) => {
      toast({ title: t('duplicateFailed'), description: describe(error), tone: 'danger' });
    },
  });
  const close = () => {
    setDialog(null);
  };
  return (
    <section aria-labelledby="theme-library" className="flex max-w-3xl flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="theme-library" className="text-base font-semibold">
          {t('library')}
        </h2>
        {editable ? (
          <Button
            variant="secondary"
            onClick={() => {
              setDialog({ kind: 'add' });
            }}
          >
            {t('addTheme')}
          </Button>
        ) : null}
      </div>
      <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
        {themes.map((theme) => (
          <li key={theme.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div>
              <p className="font-medium">{theme.name}</p>
              <p className="text-sm text-fg-muted">
                {t('version', { theme: theme.theme.name, version: theme.themeVersion })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={theme.role === 'published' ? 'success' : 'neutral'}>
                {t(`roles.${theme.role}`)}
              </Badge>
              {theme.role === 'draft' ? (
                <Button variant="secondary" asChild>
                  <Link
                    to="/stores/$storeId/editor/$themeId"
                    params={{ storeId: store.id, themeId: theme.id }}
                    aria-label={t('customizeOf', { name: theme.name })}
                  >
                    {t('customize')}
                  </Link>
                </Button>
              ) : null}
              <Actions
                theme={theme}
                editable={editable}
                publishable={can(store, 'themes:publish')}
                duplicating={duplicate.isPending}
                onOpen={setDialog}
                onDuplicate={() => {
                  duplicate.mutate(theme);
                }}
              />
            </div>
          </li>
        ))}
      </ul>
      {dialog === null ? null : dialog.kind === 'add' ? (
        <AddThemeDialog api={api} store={store} onClose={close} />
      ) : dialog.kind === 'publish' ? (
        <PublishDialog api={api} store={store} theme={dialog.theme} onClose={close} />
      ) : dialog.kind === 'rename' ? (
        <RenameThemeDialog api={api} store={store} theme={dialog.theme} onClose={close} />
      ) : (
        <DeleteThemeDialog api={api} store={store} theme={dialog.theme} onClose={close} />
      )}
    </section>
  );
}

function Actions({
  theme,
  editable,
  publishable,
  duplicating,
  onOpen,
  onDuplicate,
}: {
  readonly theme: ThemeInstance;
  readonly editable: boolean;
  readonly publishable: boolean;
  readonly duplicating: boolean;
  readonly onOpen: (dialog: OpenDialog) => void;
  readonly onDuplicate: () => void;
}): JSX.Element | null {
  const t = useTranslations('admin.themes');
  const draft = theme.role === 'draft';
  if (!editable && !(publishable && draft)) return null;
  const item = (kind: 'publish' | 'rename' | 'delete', label: string) => (
    <DropdownMenuItem
      onSelect={() => {
        onOpen({ kind, theme });
      }}
    >
      {label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t('actionsFor', { name: theme.name })}>
          <EllipsisIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {publishable && draft ? item('publish', t('publishTheme')) : null}
        {editable ? (
          <>
            {item('rename', t('rename'))}
            <DropdownMenuItem disabled={duplicating} onSelect={onDuplicate}>
              {t('duplicate')}
            </DropdownMenuItem>
            {draft ? item('delete', t('delete')) : null}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface DialogProps extends LibraryProps {
  readonly onClose: () => void;
}

function AddThemeDialog({ api, store, onClose }: DialogProps): JSX.Element {
  const t = useTranslations('admin.themes');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const describe = useDescribeChange();
  const refresh = useRefreshThemes(store);
  const catalog = useQuery(themeCatalogQuery(api, store.id));
  const add = useMutation({
    mutationFn: (themeId: string) =>
      api.installTheme({ params: { storeId: store.id }, body: { themeId } }),
    meta: { failures: 'local' },
    onSuccess: async ({ name }) => {
      toast({ title: t('added', { name }), tone: 'success' });
      onClose();
      await refresh();
    },
    onError: (error) => {
      toast({ title: t('addFailed'), description: describe(error), tone: 'danger' });
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !add.isPending) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('addThemeTitle')}</DialogTitle>
          <DialogDescription>{t('addThemeDescription')}</DialogDescription>
        </DialogHeader>
        {catalog.isError ? (
          <Banner
            tone="danger"
            title={t('catalogFailed')}
            description={describe(catalog.error)}
            action={
              <Button variant="secondary" onClick={() => void catalog.refetch()}>
                {t('retry')}
              </Button>
            }
          />
        ) : catalog.data === undefined ? (
          <LoadingState label={t('catalogLoading')}>
            <Skeleton className="h-16 w-full" />
          </LoadingState>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {catalog.data.data.map(({ id, name, author, versions }) => (
              <li key={id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div>
                  <p className="font-medium">
                    {t('version', { theme: name, version: versions.at(-1)?.version ?? '' })}
                  </p>
                  <p className="text-sm text-fg-muted">{t('by', { author })}</p>
                </div>
                <Button
                  disabled={add.isPending}
                  onClick={() => {
                    add.mutate(id);
                  }}
                >
                  {t('add', { name })}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RenameThemeDialog({
  api,
  store,
  theme,
  onClose,
}: DialogProps & { readonly theme: ThemeInstance }): JSX.Element {
  const t = useTranslations('admin.themes');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const describe = useDescribeChange();
  const refresh = useRefreshThemes(store);
  const id = useId();
  const [name, setName] = useState(theme.name);
  const rename = useMutation({
    mutationFn: () =>
      api.updateTheme({
        params: { storeId: store.id, themeId: theme.id },
        expectedVersion: theme.version,
        body: { name: name.trim() },
      }),
    meta: { failures: 'local' },
    onSettled: async (_, error) => {
      onClose();
      if (error !== null) {
        toast({ title: t('changeFailed'), description: describe(error), tone: 'danger' });
      }
      await refresh();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !rename.isPending) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            rename.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('renameTitle', { name: theme.name })}</DialogTitle>
            <DialogDescription>{t('renameDescription')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{t('name')}</Label>
            <Input
              id={id}
              autoComplete="off"
              required
              maxLength={THEME_INSTANCE_NAME_MAX}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={name.trim() === '' || rename.isPending}>
              {t('rename')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteThemeDialog({
  api,
  store,
  theme,
  onClose,
}: DialogProps & { readonly theme: ThemeInstance }): JSX.Element {
  const t = useTranslations('admin.themes');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const describe = useDescribeChange();
  const refresh = useRefreshThemes(store);
  const remove = useMutation({
    mutationFn: () =>
      api.deleteTheme({
        params: { storeId: store.id, themeId: theme.id },
        expectedVersion: theme.version,
      }),
    meta: { failures: 'local' },
    onSettled: async (_, error) => {
      onClose();
      toast(
        error === null
          ? { title: t('deleted', { name: theme.name }), tone: 'success' }
          : { title: t('changeFailed'), description: describe(error), tone: 'danger' },
      );
      await refresh();
    },
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('deleteTitle', { name: theme.name })}
      description={t('deleteDescription')}
      confirmLabel={t('deleteConfirm')}
      cancelLabel={t('cancel')}
      closeLabel={tDialog('close')}
      pending={remove.isPending}
      onConfirm={() => {
        remove.mutate();
      }}
    />
  );
}
