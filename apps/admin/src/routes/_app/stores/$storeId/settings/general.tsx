import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError } from '@sb/api-client';
import { GeneralSettings, UNIT_SYSTEMS, WEIGHT_UNITS_BY_SYSTEM } from '@sb/contracts';
import { countryOptions } from '@sb/i18n';
import {
  Banner,
  Button,
  Form,
  LoadingState,
  Page,
  PageHeader,
  SaveBar,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import { type JSX, type ReactNode, useEffect, useMemo, useState } from 'react';
import { type Path, useForm } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';
import type { z } from 'zod';

import {
  generalSettingsQuery,
  ME_QUERY_KEY,
  type MeStore,
  storeQuery,
} from '../../../../../api.ts';
import { UnsavedChanges } from '../../../../../components/unsaved-changes.tsx';
import {
  applyFieldIssues,
  optionalMessage,
  problemCodeOf,
  useDescribeError,
  useDescribeFailure,
} from '../../../../../errors.ts';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { timeZoneOptions } from '../../../../../stores/regional.ts';
import { CloseStore } from '../../../../../stores/close-store.tsx';
import { useCurrentStore } from '../route.tsx';

/** Settings → General (TEN-005, P1.8.5). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/general')({
  component: GeneralSettingsPage,
});

const schema = GeneralSettings.omit({ version: true });

type Values = z.input<typeof schema>;
type Settings = z.output<typeof GeneralSettings>;

const FIELDS: readonly Path<Values>[] = [
  'name',
  'timezone',
  'contactEmail',
  'legalName',
  'address.line1',
  'address.line2',
  'address.city',
  'address.region',
  'address.postalCode',
  'unitSystem',
  'weightUnit',
  'orderNumberPrefix',
  'orderNumberSuffix',
];

/** The form's values: the settings without their version, which travels in `If-Match`. */
function valuesOf(settings: Settings): Values {
  return schema.parse(settings);
}

function valueAt(values: Values, path: Path<Values>): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (value, key) =>
        typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined,
      values,
    );
}

const FORM_ID = 'general-settings';

function GeneralSettingsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="settings:read">
      <GeneralSettingsSection store={store} />
    </RequirePermission>
  );
}

/** Fetches only once the permission is known, so that a role without it calls nothing. */
function GeneralSettingsSection({ store }: { readonly store: MeStore }): JSX.Element {
  const t = useTranslations('admin.settings.general');
  const { api } = Route.useRouteContext();
  const settings = useQuery(generalSettingsQuery(api, store.id));
  return (
    <Page width="form">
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
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-48 w-full" />
        </LoadingState>
      ) : settings.isError ? (
        <SettingsFailed error={settings.error} retry={() => void settings.refetch()} />
      ) : (
        <>
          <GeneralSettingsForm
            key={store.id}
            settings={settings.data}
            editable={can(store, 'settings:write')}
          />
          {/* After what the page is for, and never before it has arrived. */}
          <CloseStore api={api} store={store} />
        </>
      )}
    </Page>
  );
}

function SettingsFailed({
  error,
  retry,
}: {
  readonly error: unknown;
  readonly retry: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.general');
  const describeFailure = useDescribeFailure();
  return (
    <Banner
      tone="danger"
      title={t('loadFailed')}
      description={describeFailure(error)}
      action={
        <Button variant="secondary" onClick={retry}>
          {t('retry')}
        </Button>
      }
    />
  );
}

function GeneralSettingsForm({
  settings,
  editable,
}: {
  readonly settings: Settings;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.settings.general');
  const tAll = useTranslations();
  const locale = useLocale();
  const store = useCurrentStore();
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const describeError = useDescribeError('admin.settings.general.errors');
  const describeFailure = useDescribeFailure();
  const details = useQuery(storeQuery(api, store.id));
  // The version the form's values were read at; a conflict moves it to the current one.
  const [version, setVersion] = useState(settings.version);
  const [conflict, setConflict] = useState<Settings | null>(null);
  const form = useForm<Values, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: valuesOf(settings),
  });
  const { isDirty } = form.formState;

  // A store weighs in its own unit system: changing the system picks its first unit.
  useEffect(() => {
    const subscription = form.watch((values, { name }) => {
      if (name !== 'unitSystem' || values.unitSystem === undefined) return;
      const units = WEIGHT_UNITS_BY_SYSTEM[values.unitSystem];
      if (values.weightUnit === undefined || !units.includes(values.weightUnit)) {
        form.setValue('weightUnit', units[0] ?? 'kg', { shouldDirty: true });
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [form]);

  const save = useMutation({
    mutationFn: ({
      body,
      expectedVersion,
    }: {
      body: z.output<typeof schema>;
      expectedVersion: number;
    }) => api.updateGeneralSettings({ params: { storeId: store.id }, body, expectedVersion }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      queryClient.setQueryData(generalSettingsQuery(api, store.id).queryKey, saved);
      setVersion(saved.version);
      setConflict(null);
      form.reset(valuesOf(saved));
      toast({ title: t('saved'), tone: 'success' });
      // The name shows in the store switcher and on Home.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: storeQuery(api, store.id).queryKey }),
      ]);
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = GeneralSettings.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      if (problemCodeOf(error) === 'validation_error') {
        const rest = applyFieldIssues(error, form.setError, FIELDS);
        if (rest.length === 0) return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const changedFields = useMemo(() => {
    if (conflict === null) return [];
    const base = form.formState.defaultValues as Values;
    const current = valuesOf(conflict);
    return FIELDS.filter(
      (field) => JSON.stringify(valueAt(base, field)) !== JSON.stringify(valueAt(current, field)),
    );
  }, [conflict, form.formState.defaultValues]);

  const countries = useMemo(() => countryOptions(locale), [locale]);
  const timeZones = useMemo(() => timeZoneOptions(), []);
  const countryName = countries.find(({ value }) => value === details.data?.countryCode)?.label;
  const prefix = form.watch('orderNumberPrefix');
  const suffix = form.watch('orderNumberSuffix');

  return (
    <>
      <UnsavedChanges when={isDirty && !save.isPending} />
      {conflict === null ? null : (
        <Banner
          tone="warning"
          title={t('conflictTitle')}
          description={
            <>
              {t('conflictDescription')}{' '}
              {changedFields.length === 0
                ? null
                : t('conflictFields', {
                    fields: new Intl.ListFormat(locale, { type: 'conjunction' }).format(
                      changedFields.map(
                        (field) =>
                          optionalMessage(tAll, `admin.settings.general.fields.${field}`) ?? field,
                      ),
                    ),
                  })}
            </>
          }
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  form.reset(valuesOf(conflict));
                  setVersion(conflict.version);
                  setConflict(null);
                  queryClient.setQueryData(generalSettingsQuery(api, store.id).queryKey, conflict);
                }}
              >
                {t('conflictReload')}
              </Button>
              <Button
                onClick={() => {
                  setVersion(conflict.version);
                  setConflict(null);
                  void form.handleSubmit((body) => {
                    save.mutate({ body, expectedVersion: conflict.version });
                  })();
                }}
              >
                {t('conflictOverwrite')}
              </Button>
            </div>
          }
        />
      )}
      {editable ? null : <Banner title={t('readOnly')} />}
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        className="gap-6"
        onSubmit={(event) =>
          void form.handleSubmit((body) => {
            save.mutate({ body, expectedVersion: version });
          })(event)
        }
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <Section title={t('storeSection')} description={t('storeSectionDescription')}>
            <TextField name="name" label={t('fields.name')} autoComplete="organization" />
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <Fixed label={t('handle')} value={details.data?.handle} />
              <Fixed label={t('country')} value={countryName ?? details.data?.countryCode} />
              <Fixed label={t('currency')} value={details.data?.currencyCode} />
            </dl>
            <p className="text-sm text-fg-muted">{t('fixedNote')}</p>
          </Section>
          <Section title={t('contactSection')} description={t('contactSectionDescription')}>
            <TextField
              name="contactEmail"
              label={t('fields.contactEmail')}
              type="email"
              autoComplete="email"
              description={t('contactEmailHelp')}
            />
          </Section>
          <Section title={t('businessSection')} description={t('businessSectionDescription')}>
            <TextField name="legalName" label={t('fields.legalName')} autoComplete="organization" />
            <TextField
              name="address.line1"
              label={t('fields.address.line1')}
              autoComplete="address-line1"
            />
            <TextField
              name="address.line2"
              label={t('fields.address.line2')}
              autoComplete="address-line2"
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                name="address.city"
                label={t('fields.address.city')}
                autoComplete="address-level2"
              />
              <TextField
                name="address.region"
                label={t('fields.address.region')}
                autoComplete="address-level1"
              />
              <TextField
                name="address.postalCode"
                label={t('fields.address.postalCode')}
                autoComplete="postal-code"
              />
            </div>
          </Section>
          <Section title={t('standardsSection')} description={t('standardsSectionDescription')}>
            <SelectField name="timezone" label={t('fields.timezone')} options={timeZones} />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                name="unitSystem"
                label={t('fields.unitSystem')}
                options={UNIT_SYSTEMS.map((system) => ({
                  value: system,
                  label: t(`unitSystems.${system}`),
                }))}
              />
              <SelectField
                name="weightUnit"
                label={t('fields.weightUnit')}
                options={WEIGHT_UNITS_BY_SYSTEM[form.watch('unitSystem')].map((unit) => ({
                  value: unit,
                  label: t(`weightUnits.${unit}`),
                }))}
              />
            </div>
          </Section>
          <Section title={t('orderSection')} description={t('orderSectionDescription')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                name="orderNumberPrefix"
                label={t('fields.orderNumberPrefix')}
                autoComplete="off"
              />
              <TextField
                name="orderNumberSuffix"
                label={t('fields.orderNumberSuffix')}
                autoComplete="off"
              />
            </div>
            <p className="text-sm text-fg-muted">
              {t('orderNumberPreview', { example: `${prefix}1001${suffix}` })}
            </p>
          </Section>
        </fieldset>
      </Form>
      {editable ? (
        <SaveBar
          visible={isDirty}
          form={FORM_ID}
          message={t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={t('save')}
          saving={save.isPending}
          onDiscard={() => {
            form.reset();
          }}
        />
      ) : null}
    </>
  );
}

function Section({
  title,
  description,
  children,
}: {
  readonly title: string;
  readonly description: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface-raised shadow-sm p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-sm text-fg-muted">{description}</p>
      </div>
      {children}
    </section>
  );
}

function Fixed({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string | undefined;
}): JSX.Element {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="font-medium">{value ?? <Skeleton className="h-5 w-24" />}</dd>
    </div>
  );
}
