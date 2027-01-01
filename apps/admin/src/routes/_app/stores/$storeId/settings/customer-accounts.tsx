import { ApiError } from '@sb/api-client';
import { CustomerAccountsSettings } from '@sb/contracts';
import {
  Banner,
  Button,
  CheckboxField,
  Form,
  LoadingState,
  PageHeader,
  SaveBar,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import { type Answer, customerAccountsQuery, type MeStore } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { UnsavedChanges } from '../../../../../components/unsaved-changes.tsx';
import { problemCodeOf, useDescribeError, useDescribeFailure } from '../../../../../errors.ts';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** Settings → Customer accounts (IDN-013, P4.3.6). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/customer-accounts')({
  component: CustomerAccountsPage,
});

type Settings = Answer<'getCustomerAccountsSettings'>;

const FORM_ID = 'customer-accounts-settings';

function CustomerAccountsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="settings:read">
      <CustomerAccounts store={store} />
    </RequirePermission>
  );
}

function CustomerAccounts({ store }: { readonly store: MeStore }): JSX.Element {
  const t = useTranslations('admin.settings.customerAccounts');
  const { api } = Route.useRouteContext();
  const describeFailure = useDescribeFailure();
  const settings = useQuery(customerAccountsQuery(api, store.id));
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
      <PageHeader
        title={t('title')}
        description={t('description')}
        back={
          <Link
            to="/stores/$storeId/settings"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('back')}
          </Link>
        }
      />
      {settings.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-32 w-full" />
        </LoadingState>
      ) : settings.isError ? (
        <Banner
          tone="danger"
          title={t('loadFailed')}
          description={describeFailure(settings.error)}
          action={
            <Button variant="secondary" onClick={() => void settings.refetch()}>
              {t('retry')}
            </Button>
          }
        />
      ) : (
        <CustomerAccountsForm
          store={store}
          settings={settings.data}
          editable={can(store, 'settings:write')}
        />
      )}
    </div>
  );
}

function CustomerAccountsForm({
  store,
  settings,
  editable,
}: {
  readonly store: MeStore;
  readonly settings: Settings;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.settings.customerAccounts');
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const describeError = useDescribeError('admin.settings.customerAccounts.errors');
  const describeFailure = useDescribeFailure();
  const { queryKey } = customerAccountsQuery(api, store.id);
  const [version, setVersion] = useState(settings.version);
  const form = useForm<{ enabled: boolean }>({ defaultValues: { enabled: settings.enabled } });
  const { isDirty } = form.formState;
  const save = useMutation({
    mutationFn: (body: { enabled: boolean }) =>
      api.updateCustomerAccountsSettings({
        params: { storeId: store.id },
        body,
        expectedVersion: version,
      }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKey, saved);
      setVersion(saved.version);
      form.reset({ enabled: saved.enabled });
      toast({ title: t('saved'), tone: 'success' });
      // The store's groups of settings share one version.
      await queryClient.invalidateQueries({
        queryKey: ['stores', store.id, 'settings', 'general'],
      });
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = CustomerAccountsSettings.safeParse(error.current);
        // One choice: saving again, at the version there now, is all there is to resolve.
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
      {editable ? null : <Banner title={t('readOnly')} />}
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        className="gap-6"
        onSubmit={(event) =>
          void form.handleSubmit((body) => {
            save.mutate(body);
          })(event)
        }
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <Section title={t('signIn')}>
            <CheckboxField
              name="enabled"
              label={t('fields.enabled')}
              description={t('enabledHelp')}
            />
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
