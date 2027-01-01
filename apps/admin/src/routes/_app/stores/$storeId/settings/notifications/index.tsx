import { ApiError } from '@sb/api-client';
import { NotificationSettings, SENDER_NAME_MAX_LENGTH } from '@sb/contracts';
import { Checkbox, Form, LoadingState, SaveBar, Skeleton, TextField, useToast } from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { type JSX, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import {
  type Answer,
  notificationPreferencesQuery,
  notificationSettingsQuery,
} from '../../../../../../api.ts';
import { Section } from '../../../../../../catalog/section.tsx';
import { NoAccess } from '../../../../../../components/route-states.tsx';
import { UnsavedChanges } from '../../../../../../components/unsaved-changes.tsx';
import { problemCodeOf, useDescribeError, useDescribeFailure } from '../../../../../../errors.ts';
import { cursorSearchFields } from '../../../../../../lists/pages.ts';
import {
  BrandingFields,
  type BrandingValues,
} from '../../../../../../notifications/branding-fields.tsx';
import { EmailLog } from '../../../../../../notifications/email-log.tsx';
import { NotificationEmails } from '../../../../../../notifications/notification-emails.tsx';
import { OwnAddress } from '../../../../../../notifications/own-address.tsx';
import { LoadFailed, SettingsHeader } from '../../../../../../settings/settings-page.tsx';
import { can } from '../../../../../../shell/navigation.ts';
import { useCurrentStore } from '../../route.tsx';

/** The email log's page, in the URL. */
const logSearch = z.object({ ...cursorSearchFields });

/**
 * Settings → Notifications (NTF-001, P4.10.5): who emails come from and what they look like, for
 * those who see the settings; what one is told about and the sent emails, for those who see orders.
 */
export const Route = createFileRoute('/_app/stores/$storeId/settings/notifications/')({
  validateSearch: logSearch,
  component: NotificationsPage,
});

type Settings = Answer<'getNotificationSettings'>;

const FORM_ID = 'notification-settings';

interface Values extends BrandingValues {
  readonly senderName: string;
}

const valuesOf = ({ senderName, logoId, color, footer }: Settings): Values => ({
  senderName,
  logoId,
  color,
  footer,
});

function NotificationsPage(): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  const store = useCurrentStore();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const seesSettings = can(store, 'settings:read');
  const seesOrders = can(store, 'orders:read');
  if (!seesSettings && !seesOrders) return <NoAccess />;
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
      <SettingsHeader storeId={store.id} title={t('title')} description={t('description')} />
      {seesOrders ? <OwnPreferences /> : null}
      {seesSettings ? <Sender /> : null}
      {seesSettings ? <OwnAddress /> : null}
      {seesSettings ? <NotificationEmails store={store} /> : null}
      {seesOrders ? (
        <EmailLog
          store={store}
          search={search}
          onPage={(change) => {
            void navigate({ search: (current) => change(current) });
          }}
        />
      ) : null}
    </div>
  );
}

function OwnPreferences(): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  const store = useCurrentStore();
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const id = useId();
  const query = notificationPreferencesQuery(api, store.id);
  const preferences = useQuery(query);
  const choose = useMutation({
    mutationFn: (body: Answer<'getNotificationPreferences'>) =>
      api.updateNotificationPreferences({ params: { storeId: store.id }, body }),
    meta: { failures: 'local' },
    onSuccess: (saved) => {
      queryClient.setQueryData(query.queryKey, saved);
      toast({ title: t('preferenceSaved'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('preferenceFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <Section title={t('you')}>
      {preferences.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : preferences.isError ? (
        <LoadFailed
          title={t('loadFailed')}
          retryLabel={t('retry')}
          error={preferences.error}
          retry={() => void preferences.refetch()}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {(['newOrder', 'lowStock'] as const).map((what) => {
            // What was asked for shows at once, and goes back when it was not saved.
            const chosen = choose.isPending ? choose.variables : preferences.data;
            return (
              <div key={what} className="flex items-start gap-3">
                <Checkbox
                  id={`${id}-${what}`}
                  aria-describedby={`${id}-${what}-help`}
                  checked={chosen[what]}
                  disabled={choose.isPending}
                  onChange={(event) => {
                    choose.mutate({ ...preferences.data, [what]: event.currentTarget.checked });
                  }}
                />
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${id}-${what}`} className="text-sm font-medium">
                    {t(`fields.${what}`)}
                  </label>
                  <p id={`${id}-${what}-help`} className="text-sm text-fg-muted">
                    {t(`${what}Help`)}
                  </p>
                </div>
              </div>
            );
          })}
          <p className="text-sm text-fg-muted">{t('onlyYou')}</p>
        </div>
      )}
    </Section>
  );
}

function Sender(): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const settings = useQuery(notificationSettingsQuery(api, store.id));
  return settings.isPending ? (
    <LoadingState label={t('loading')}>
      <Skeleton className="h-32 w-full" />
    </LoadingState>
  ) : settings.isError ? (
    <LoadFailed
      title={t('loadFailed')}
      retryLabel={t('retry')}
      error={settings.error}
      retry={() => void settings.refetch()}
    />
  ) : (
    <SenderForm settings={settings.data} />
  );
}

function SenderForm({ settings }: { readonly settings: Settings }): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  const store = useCurrentStore();
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const describeError = useDescribeError('admin.settings.notifications.errors');
  const describeFailure = useDescribeFailure();
  const editable = can(store, 'settings:write');
  const [version, setVersion] = useState(settings.version);
  const form = useForm({ defaultValues: valuesOf(settings) });
  const { isDirty, dirtyFields } = form.formState;
  const save = useMutation({
    mutationFn: (values: Values) =>
      api.updateNotificationSettings({
        params: { storeId: store.id },
        // Only what was changed here: the rest may have been changed elsewhere.
        body: {
          ...(dirtyFields.senderName === true ? { senderName: values.senderName } : {}),
          ...(dirtyFields.logoId === true ? { logoId: values.logoId } : {}),
          ...(dirtyFields.color === true ? { color: values.color } : {}),
          ...(dirtyFields.footer === true ? { footer: values.footer } : {}),
        },
        expectedVersion: version,
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      queryClient.setQueryData(notificationSettingsQuery(api, store.id).queryKey, saved);
      setVersion(saved.version);
      form.reset(valuesOf(saved));
      toast({ title: t('saved'), tone: 'success' });
      // The store's groups of settings share one version, and the previews name the sender.
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['stores', store.id, 'settings'],
          predicate: ({ queryKey }) => queryKey[3] !== 'notifications',
        }),
        queryClient.invalidateQueries({
          queryKey: ['stores', store.id, 'notifications', 'preview'],
        }),
      ]);
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = NotificationSettings.safeParse(error.current);
        // The name is on the screen: saving again, at the version there now, resolves it.
        if (current.success) setVersion(current.data.version);
        toast({ title: t('conflictTitle'), description: t('conflictDescription') });
        return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <>
      <UnsavedChanges when={isDirty && !save.isPending} />
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            save.mutate(values);
          })(event)
        }
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <Section title={t('sender')} description={editable ? t('senderHelp') : t('readOnly')}>
            <TextField
              name="senderName"
              label={t('fields.senderName')}
              description={t('senderNameHelp')}
              placeholder={store.name}
              maxLength={SENDER_NAME_MAX_LENGTH}
            />
          </Section>
          <Section title={t('branding.title')} description={t('branding.help')}>
            <BrandingFields api={api} store={store} disabled={!editable || save.isPending} />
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
            form.reset();
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </>
  );
}
