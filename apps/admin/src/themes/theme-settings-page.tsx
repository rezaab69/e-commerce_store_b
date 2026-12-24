// Online store → Themes (P3.6.4; THM-004, THM-009): the theme shoppers see, a form for its global
// settings, built from its manifest, with its style presets, then publish and view the store.
// Settings are saved to the theme's working copy, which shoppers do not see until it is published
// (storefront §6); the theme library lists the other themes of the store.
import { ApiError } from '@sb/api-client';
import { ManifestSettings, ThemeSettings as ThemeSettingsSchema } from '@sb/contracts';
import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  LoadingState,
  PageHeader,
  SaveBar,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ExternalLinkIcon } from 'lucide-react';
import { type JSX, useId, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import {
  type AdminApi,
  type Answer,
  type MeStore,
  storeQuery,
  themeManifestQuery,
  themeQuery,
  themeSettingsQuery,
  themesQuery,
  type ThemeInstance,
} from '../api.ts';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { storefrontUrl } from '../env.ts';
import { problemCodeOf, useDescribeFailure } from '../errors.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { can } from '../shell/navigation.ts';
import { SettingsForm } from './settings-form.tsx';
import {
  effectiveValues,
  labelOf,
  type SettingProblem,
  settingProblem,
  storedValues,
} from './settings-values.ts';

type Settings = Answer<'getThemeSettings'>;

const FORM_ID = 'theme-settings';

export function ThemesPage({
  api,
  store,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
}): JSX.Element {
  const t = useTranslations('admin.themes');
  const themes = useQuery(themesQuery(api, store.id));
  const details = useQuery(storeQuery(api, store.id));
  const published = themes.data?.data.find(({ role }) => role === 'published') ?? null;
  const domain = details.data?.primaryDomain ?? null;
  return (
    <div className="flex flex-1 flex-col gap-6">
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          domain === null ? null : (
            <Button variant="secondary" asChild>
              <a href={storefrontUrl(domain)} target="_blank" rel="noreferrer">
                {t('viewStore')}
                <ExternalLinkIcon aria-hidden className="size-4" />
                <span className="sr-only">{t('newTab')}</span>
              </a>
            </Button>
          )
        }
      />
      {themes.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-24 w-full max-w-3xl" />
          <Skeleton className="h-64 w-full max-w-3xl" />
        </LoadingState>
      ) : themes.isError ? (
        <ListFailed error={themes.error} retry={() => void themes.refetch()} />
      ) : published === null ? (
        <Banner tone="warning" title={t('noTheme')} description={t('noThemeDescription')} />
      ) : (
        <>
          <CurrentTheme api={api} store={store} themeId={published.id} />
          <ThemeSettingsSection key={published.id} api={api} store={store} themeId={published.id} />
          <ThemeLibrary themes={themes.data.data} />
        </>
      )}
    </div>
  );
}

/** The published theme, whether it has changes shoppers do not see yet, and publishing them. */
function CurrentTheme({
  api,
  store,
  themeId,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly themeId: string;
}): JSX.Element | null {
  const t = useTranslations('admin.themes');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const theme = useQuery(themeQuery(api, store.id, themeId));
  const [confirming, setConfirming] = useState(false);
  const publish = useMutation({
    mutationFn: () => api.publishTheme({ params: { storeId: store.id, themeId } }),
    meta: { failures: 'local' },
    onSuccess: async (instance) => {
      setConfirming(false);
      queryClient.setQueryData(themeQuery(api, store.id, themeId).queryKey, instance);
      toast({ title: t('published'), description: t('publishedDescription'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'themes'] });
    },
    onError: (error) => {
      setConfirming(false);
      toast({ title: t('publishFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  if (theme.data === undefined) return <Skeleton className="h-24 w-full max-w-3xl" />;
  const instance = theme.data;
  return (
    <section
      aria-labelledby="current-theme"
      className="flex max-w-3xl flex-col gap-3 rounded-lg border border-border bg-surface-raised p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p className="text-sm text-fg-muted">{t('current')}</p>
          <h2 id="current-theme" className="text-lg font-semibold">
            {instance.name}
          </h2>
          <p className="text-sm text-fg-muted">
            {t('version', { theme: instance.theme.name, version: instance.themeVersion })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {instance.hasUnpublishedChanges ? (
            <Badge tone="warning">{t('unpublishedChanges')}</Badge>
          ) : (
            <Badge tone="success">{t('upToDate')}</Badge>
          )}
          <Button variant="secondary" asChild>
            <Link
              to="/stores/$storeId/editor/$themeId"
              params={{ storeId: store.id, themeId: instance.id }}
            >
              {t('customize')}
            </Link>
          </Button>
          {can(store, 'themes:publish') ? (
            <Button
              disabled={!instance.hasUnpublishedChanges || publish.isPending}
              onClick={() => {
                setConfirming(true);
              }}
            >
              {t('publish')}
            </Button>
          ) : null}
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('publishTitle')}
        description={t('publishDescription')}
        confirmLabel={t('publish')}
        cancelLabel={t('cancel')}
        closeLabel={t('cancel')}
        pending={publish.isPending}
        onConfirm={() => {
          publish.mutate();
        }}
      />
    </section>
  );
}

function ThemeLibrary({ themes }: { readonly themes: readonly ThemeInstance[] }): JSX.Element {
  const t = useTranslations('admin.themes');
  return (
    <section aria-labelledby="theme-library" className="flex max-w-3xl flex-col gap-3">
      <h2 id="theme-library" className="text-base font-semibold">
        {t('library')}
      </h2>
      <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
        {themes.map((theme) => (
          <li key={theme.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div>
              <p className="font-medium">{theme.name}</p>
              <p className="text-sm text-fg-muted">
                {t('version', { theme: theme.theme.name, version: theme.themeVersion })}
              </p>
            </div>
            <Badge tone={theme.role === 'published' ? 'success' : 'neutral'}>
              {t(`roles.${theme.role}`)}
            </Badge>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ThemeSettingsSection({
  api,
  store,
  themeId,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly themeId: string;
}): JSX.Element {
  const t = useTranslations('admin.themes');
  const locale = useLocale();
  const settings = useQuery(themeSettingsQuery(api, store.id, themeId));
  const answer = useQuery(themeManifestQuery(api, store.id, themeId, locale));
  const manifest = useMemo(
    () =>
      answer.data === undefined ? undefined : ManifestSettings.safeParse(answer.data.manifest),
    [answer.data],
  );
  if (settings.isError || answer.isError) {
    return (
      <ListFailed
        error={settings.error ?? answer.error}
        retry={() => {
          void settings.refetch();
          void answer.refetch();
        }}
      />
    );
  }
  if (settings.isPending || answer.isPending || manifest === undefined) {
    return (
      <LoadingState label={t('loadingSettings')}>
        <Skeleton className="h-64 w-full max-w-3xl" />
      </LoadingState>
    );
  }
  if (!manifest.success) {
    return (
      <Banner tone="danger" title={t('unreadable')} description={t('unreadableDescription')} />
    );
  }
  return (
    <ThemeSettingsForm
      api={api}
      store={store}
      themeId={themeId}
      settings={settings.data}
      manifest={manifest.data}
      messages={answer.data.messages}
    />
  );
}

function ThemeSettingsForm({
  api,
  store,
  themeId,
  settings,
  manifest,
  messages,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly themeId: string;
  readonly settings: Settings;
  readonly manifest: ManifestSettings;
  readonly messages: Readonly<Record<string, unknown>>;
}): JSX.Element {
  const t = useTranslations('admin.themes');
  const tProblems = useTranslations('admin.themes.settingsForm.problems');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const presetId = useId();
  const editable = can(store, 'themes:write');
  const schema = manifest.settings;
  const [base, setBase] = useState(settings);
  const [values, setValues] = useState(() => effectiveValues(schema, settings.settings));
  const [serverErrors, setServerErrors] = useState<Readonly<Record<string, string>>>({});
  const [conflict, setConflict] = useState<Settings | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const request = storedValues(schema, values);
  const dirty =
    JSON.stringify(request) !==
    JSON.stringify(storedValues(schema, effectiveValues(schema, base.settings)));

  const describe = (problem: SettingProblem): string => {
    switch (problem.code) {
      case 'invalid_format':
        return tProblems('invalidFormat');
      case 'video_host':
        return tProblems('videoHost');
      case 'too_long':
        return tProblems('tooLong', { maximum: problem.maximum });
      case 'too_big':
        return tProblems('tooBig', { maximum: problem.maximum });
      case 'too_many':
        return tProblems('tooMany', { maximum: problem.maximum });
      case 'too_small':
        return tProblems('tooSmall', { minimum: problem.minimum });
      case 'not_on_step':
        return tProblems('notOnStep', { step: problem.step });
    }
  };
  const problems: Record<string, string> = {};
  for (const [key, descriptor] of Object.entries(schema)) {
    const problem = settingProblem(descriptor, values[key]);
    if (problem !== null) problems[key] = describe(problem);
  }
  const errors = { ...serverErrors, ...(showProblems ? problems : {}) };

  const accept = (saved: Settings) => {
    setBase(saved);
    setValues(effectiveValues(schema, saved.settings));
    setServerErrors({});
    setConflict(null);
    setShowProblems(false);
    queryClient.setQueryData(themeSettingsQuery(api, store.id, themeId).queryKey, saved);
  };

  const save = useMutation({
    mutationFn: (expectedVersion: number) =>
      api.updateThemeSettings({
        params: { storeId: store.id, themeId },
        body: { settings: request },
        expectedVersion,
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      accept(saved);
      toast({ title: t('saved'), description: t('savedDescription'), tone: 'success' });
      await queryClient.invalidateQueries({
        queryKey: themeQuery(api, store.id, themeId).queryKey,
      });
      await queryClient.invalidateQueries({ queryKey: themesQuery(api, store.id).queryKey });
    },
    onError: (error) => {
      const code = problemCodeOf(error);
      if (code === 'version_conflict' && error instanceof ApiError) {
        const current = ThemeSettingsSchema.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      if (code === 'validation_error' && error instanceof ApiError) {
        const found: Record<string, string> = {};
        for (const issue of error.problem?.errors ?? []) {
          const key = /^settings\.([^.[]+)/.exec(issue.path)?.[1];
          if (key !== undefined && key in schema) found[key] = issue.message;
        }
        if (Object.keys(found).length > 0) {
          setServerErrors(found);
          return;
        }
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const submit = (expectedVersion: number) => {
    setShowProblems(true);
    if (Object.keys(problems).length > 0) return;
    save.mutate(expectedVersion);
  };

  return (
    <section aria-labelledby="theme-settings-title" className="flex max-w-3xl flex-col gap-4">
      <UnsavedChanges when={dirty && !save.isPending} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="theme-settings-title" className="text-base font-semibold">
            {t('settings')}
          </h2>
          <p className="text-sm text-fg-muted">{t('settingsDescription')}</p>
        </div>
        {manifest.stylePresets.length > 0 && editable ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={presetId} className="text-sm font-medium">
              {t('stylePreset')}
            </label>
            <Select
              value=""
              onValueChange={(name) => {
                const preset = manifest.stylePresets.find((candidate) => candidate.name === name);
                if (preset === undefined) return;
                setValues(effectiveValues(schema, {}, preset.settings));
                setServerErrors({});
              }}
            >
              <SelectTrigger id={presetId} className="min-w-48">
                <SelectValue placeholder={t('choosePreset')} />
              </SelectTrigger>
              <SelectContent>
                {manifest.stylePresets.map((preset) => (
                  <SelectItem key={preset.name} value={preset.name}>
                    {labelOf(messages, preset.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>
      {conflict === null ? null : (
        <Banner
          tone="warning"
          title={t('conflictTitle')}
          description={t('conflictDescription')}
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  accept(conflict);
                }}
              >
                {t('conflictReload')}
              </Button>
              <Button
                onClick={() => {
                  const version = conflict.version;
                  setBase(conflict);
                  setConflict(null);
                  submit(version);
                }}
              >
                {t('conflictOverwrite')}
              </Button>
            </div>
          }
        />
      )}
      {editable ? null : <Banner title={t('readOnly')} />}
      <form
        id={FORM_ID}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit(base.version);
        }}
      >
        <SettingsForm
          schema={schema}
          values={values}
          onChange={(key, value) => {
            setValues((current) => ({ ...current, [key]: value }));
            setServerErrors((current) =>
              Object.fromEntries(Object.entries(current).filter(([field]) => field !== key)),
            );
          }}
          errors={errors}
          disabled={!editable || save.isPending}
          context={{
            api,
            storeId: store.id,
            messages,
            colorSchemes: manifest.colorSchemes,
            canUpload: can(store, 'media:write'),
          }}
        />
      </form>
      <SaveBar
        visible={editable && dirty}
        message={t('unsaved')}
        discardLabel={t('discard')}
        saveLabel={t('save')}
        onDiscard={() => {
          setValues(effectiveValues(schema, base.settings));
          setServerErrors({});
          setShowProblems(false);
        }}
        form={FORM_ID}
        saving={save.isPending}
      />
    </section>
  );
}
