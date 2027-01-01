import { ApiError } from '@sb/api-client';
import {
  SEO_DESCRIPTION_MAX_LENGTH,
  SEO_TITLE_MAX_LENGTH,
  STOREFRONT_PASSWORD_MAX_LENGTH,
  STOREFRONT_PASSWORD_MIN_LENGTH,
  StorefrontSettings,
} from '@sb/contracts';
import {
  Banner,
  CheckboxField,
  Form,
  LoadingState,
  PageHeader,
  SaveBar,
  Skeleton,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import { type Answer, storefrontSettingsQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { UnsavedChanges } from '../../../../../components/unsaved-changes.tsx';
import { problemCodeOf, useDescribeError, useDescribeFailure } from '../../../../../errors.ts';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** Online store → Preferences (TEN-007, SFR-008; P5.9.3). */
export const Route = createFileRoute('/_app/stores/$storeId/online-store/preferences')({
  component: PreferencesPage,
});

type Settings = Answer<'getStorefrontSettings'>;

const FORM_ID = 'storefront-preferences';

function PreferencesPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="settings:read">
      <Preferences />
    </RequirePermission>
  );
}

function Preferences(): JSX.Element {
  const t = useTranslations('admin.preferences');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const settings = useQuery(storefrontSettingsQuery(api, store.id));
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
      <PageHeader title={t('title')} description={t('description')} />
      {settings.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-64 w-full" />
        </LoadingState>
      ) : settings.isError ? (
        <ListFailed error={settings.error} retry={() => void settings.refetch()} />
      ) : (
        <PreferencesForm settings={settings.data} />
      )}
    </div>
  );
}

interface Values {
  readonly homeTitle: string;
  readonly homeDescription: string;
  readonly isPasswordEnabled: boolean;
  /** Empty to keep the one there is. */
  readonly password: string;
}

const valuesOf = ({ homeTitle, homeDescription, isPasswordEnabled }: Settings): Values => ({
  homeTitle,
  homeDescription,
  isPasswordEnabled,
  password: '',
});

function PreferencesForm({ settings }: { readonly settings: Settings }): JSX.Element {
  const t = useTranslations('admin.preferences');
  const store = useCurrentStore();
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const describeError = useDescribeError('admin.preferences.errors');
  const describeFailure = useDescribeFailure();
  const editable = can(store, 'settings:write');
  const [saved, setSaved] = useState(settings);
  const form = useForm<Values>({ defaultValues: valuesOf(settings) });
  const { isDirty } = form.formState;
  const isPasswordEnabled = form.watch('isPasswordEnabled');
  const save = useMutation({
    mutationFn: ({ password, ...values }: Values) =>
      api.updateStorefrontSettings({
        params: { storeId: store.id },
        body: { ...values, ...(password === '' ? {} : { password }) },
        expectedVersion: saved.version,
      }),
    meta: { failures: 'local' },
    onSuccess: async (changed) => {
      setSaved(changed);
      form.reset(valuesOf(changed));
      toast({ title: t('saved'), tone: 'success' });
      // The store's groups of settings share one version.
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'settings'] });
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = StorefrontSettings.safeParse(error.current);
        if (current.success) setSaved(current.data);
        toast({ title: t('conflictTitle'), description: t('conflictDescription') });
        return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <>
      <UnsavedChanges when={isDirty && !save.isPending} />
      {editable ? null : <Banner title={t('readOnly')} />}
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        className="gap-6"
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            const { password } = values;
            const problem =
              password === ''
                ? values.isPasswordEnabled && !saved.hasPassword && 'required'
                : password.length < STOREFRONT_PASSWORD_MIN_LENGTH && 'too_small';
            if (problem !== false) {
              form.setError('password', { type: problem }, { shouldFocus: true });
              return;
            }
            save.mutate(values);
          })(event)
        }
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <Section title={t('seo')} description={t('seoDescription')}>
            <TextField
              name="homeTitle"
              label={t('fields.homeTitle')}
              description={t('homeTitleHelp', { store: store.name })}
              maxLength={SEO_TITLE_MAX_LENGTH}
            />
            <TextareaField
              name="homeDescription"
              label={t('fields.homeDescription')}
              maxLength={SEO_DESCRIPTION_MAX_LENGTH}
            />
            <p className="text-sm text-fg-muted">
              {t.rich('socialImage', {
                link: (text) => (
                  <Link
                    to="/stores/$storeId/online-store/themes"
                    params={{ storeId: store.id }}
                    className="underline"
                  >
                    {text}
                  </Link>
                ),
              })}
            </p>
          </Section>
          <Section title={t('protection')} description={t('protectionDescription')}>
            <CheckboxField name="isPasswordEnabled" label={t('fields.isPasswordEnabled')} />
            {isPasswordEnabled ? (
              <TextField
                name="password"
                label={t(saved.hasPassword ? 'fields.newPassword' : 'fields.password')}
                description={t(saved.hasPassword ? 'newPasswordHelp' : 'passwordHelp')}
                autoComplete="off"
                maxLength={STOREFRONT_PASSWORD_MAX_LENGTH}
              />
            ) : null}
          </Section>
        </fieldset>
      </Form>
      {editable ? (
        <SaveBar
          visible={isDirty}
          message={t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={t('save')}
          onDiscard={() => {
            form.reset(valuesOf(saved));
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </>
  );
}
