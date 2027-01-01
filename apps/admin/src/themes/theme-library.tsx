// The theme library (THM-009; P5.4.4): every theme of the store, and what can be done with each.
// Themes are added from the platform's catalog or by duplicating one; publishing another one takes
// the place of the one shoppers see, which stays here as a draft.
import { THEME_INSTANCE_NAME_MAX } from '@sb/contracts';
import {
  Badge,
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
  EmptyState,
  Input,
  Label,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { EllipsisIcon, PaletteIcon, PlusIcon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore, ThemeInstance } from '../api.ts';
import { problemCodeOf, problemMeta, useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';
import { PublishDialog } from './publish-dialog.tsx';
import { ThemePicture } from './theme-picture.tsx';

interface LibraryProps {
  readonly api: AdminApi;
  readonly store: MeStore;
}

interface OpenDialog {
  readonly kind: 'publish' | 'rename' | 'delete';
  readonly theme: ThemeInstance;
}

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
    if (problemMeta(error, 'reason') === 'theme_update_failed') return t('updateNotPossible');
    return code === 'version_conflict' ? t('changedMeanwhile') : describeFailure(error);
  };
}

/** What can be done with a theme: a menu of it, the newer version it has, and their dialogs. */
export function useThemeActions({ api, store }: LibraryProps): {
  readonly menu: (theme: ThemeInstance) => JSX.Element;
  readonly update: (theme: ThemeInstance) => JSX.Element | null;
  readonly dialogs: JSX.Element | null;
} {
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
  const update = useMutation({
    mutationFn: ({ theme, version }: { readonly theme: ThemeInstance; readonly version: string }) =>
      api.prepareThemeUpdate({
        params: { storeId: store.id, themeId: theme.id },
        body: {
          name: t('updateName', { name: theme.name, version })
            .slice(0, THEME_INSTANCE_NAME_MAX)
            .trim(),
        },
      }),
    meta: { failures: 'local' },
    onSuccess: async ({ name }) => {
      toast({
        title: t('updatePrepared', { name }),
        description: t('updatePreparedDescription'),
        tone: 'success',
      });
      await refresh();
    },
    onError: (error) => {
      toast({ title: t('updateFailed'), description: describe(error), tone: 'danger' });
    },
  });
  const close = () => {
    setDialog(null);
  };
  return {
    menu: (theme) => (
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
    ),
    update: (theme) => (
      <ThemeUpdate
        theme={theme}
        editable={editable}
        pending={update.isPending}
        onUpdate={(version) => {
          update.mutate({ theme, version });
        }}
      />
    ),
    dialogs:
      dialog === null ? null : dialog.kind === 'publish' ? (
        <PublishDialog api={api} store={store} theme={dialog.theme} onClose={close} />
      ) : dialog.kind === 'rename' ? (
        <RenameThemeDialog api={api} store={store} theme={dialog.theme} onClose={close} />
      ) : (
        <DeleteThemeDialog api={api} store={store} theme={dialog.theme} onClose={close} />
      ),
  };
}

/** The theme's own name and version, without the name again when the merchant kept it. */
export function useThemeVersion(): (theme: ThemeInstance) => string {
  const t = useTranslations('admin.themes');
  return ({ name, theme, themeVersion }) =>
    name === theme.name
      ? t('versionOnly', { version: themeVersion })
      : t('version', { theme: theme.name, version: themeVersion });
}

/** The other themes of the store: `themes` are its drafts. */
export function ThemeLibrary({
  api,
  store,
  themes,
}: LibraryProps & { readonly themes: readonly ThemeInstance[] }): JSX.Element {
  const t = useTranslations('admin.themes');
  const { menu, update, dialogs } = useThemeActions({ api, store });
  const versionOf = useThemeVersion();
  const addTheme = can(store, 'themes:write') ? (
    <Button variant="secondary" asChild>
      <Link to="/stores/$storeId/online-store/theme-catalog" params={{ storeId: store.id }}>
        <PlusIcon aria-hidden />
        {t('addTheme')}
      </Link>
    </Button>
  ) : undefined;
  return (
    <section
      aria-labelledby="theme-library"
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface-raised p-4 shadow-sm md:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="theme-library" className="text-base font-semibold">
          {t('library')}
        </h2>
        {themes.length === 0 ? null : addTheme}
      </div>
      {themes.length === 0 ? (
        <EmptyState
          variant="inset"
          icon={<PaletteIcon aria-hidden />}
          title={t('libraryEmpty')}
          description={t('libraryEmptyDescription')}
          action={addTheme}
        />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {themes.map((theme) => (
            <li
              key={theme.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3 first:pt-0 last:pb-0"
            >
              <ThemePicture theme={theme.theme} className="w-24 shrink-0" />
              <div className="min-w-40 flex-1">
                <p className="font-medium">{theme.name}</p>
                <p className="text-sm text-fg-muted">{versionOf(theme)}</p>
                {update(theme)}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge>{t(`roles.${theme.role}`)}</Badge>
                <Button variant="secondary" asChild>
                  <Link
                    to="/stores/$storeId/editor/$themeId"
                    params={{ storeId: store.id, themeId: theme.id }}
                    aria-label={t('customizeOf', { name: theme.name })}
                  >
                    {t('customize')}
                  </Link>
                </Button>
                {menu(theme)}
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialogs}
    </section>
  );
}

/** A newer major version, which a merchant looks at as a draft first (THM-015). */
function ThemeUpdate({
  theme,
  editable,
  pending,
  onUpdate,
}: {
  readonly theme: ThemeInstance;
  readonly editable: boolean;
  readonly pending: boolean;
  readonly onUpdate: (version: string) => void;
}): JSX.Element | null {
  const t = useTranslations('admin.themes');
  if (theme.update === null) return null;
  const { version } = theme.update;
  return (
    <div className="mt-2 flex max-w-prose flex-col items-start gap-2 text-sm">
      <p>
        <span className="font-medium">{t('updateAvailable', { version })}</span>{' '}
        <span className="text-fg-muted">{t('updateDescription')}</span>
      </p>
      {editable ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={pending}
          aria-label={t('updateToOf', { name: theme.name, version })}
          onClick={() => {
            onUpdate(version);
          }}
        >
          {t('updateTo', { version })}
        </Button>
      ) : null}
    </div>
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
      tone={kind === 'delete' ? 'danger' : 'neutral'}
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
