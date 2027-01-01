import { zodResolver } from '@hookform/resolvers/zod';
import { CreateStoreRequest, OrganizationId } from '@sb/contracts';
import { countryOptions } from '@sb/i18n';
import { Banner, Button, Form, PageHeader, SelectField, TextField } from '@sb/ui';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { type JSX, useEffect, useMemo, useState } from 'react';
import { type Path, useForm } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';
import { z } from 'zod';

import { ME_QUERY_KEY, type Me, meQuery } from '../../../api.ts';
import { UnsavedChanges } from '../../../components/unsaved-changes.tsx';
import { env } from '../../../env.ts';
import {
  applyFieldIssues,
  problemCodeOf,
  problemMeta,
  useDescribeError,
  useDescribeFailure,
} from '../../../errors.ts';
import { AppShell, canCreateStores } from '../../../shell/app-shell.tsx';
import {
  currencyOf,
  currencyOptions,
  languageOptions,
  regionalDefaults,
  suggestHandle,
  timeZoneOptions,
} from '../../../stores/regional.ts';

/** The create-store wizard (TEN-002, P1.8.2, J1): name → address → country, currency, language. */
export const Route = createFileRoute('/_app/stores/new')({
  component: CreateStorePage,
  // A partner's development store, from the page of their apps (P8-WP3).
  validateSearch: z.object({ development: OrganizationId.optional().catch(undefined) }),
});

const schema = CreateStoreRequest.extend({ organizationId: OrganizationId });

type Values = z.input<typeof schema>;

/** The fields of each step, in order; a step is valid before the next opens. */
const STEPS: readonly (readonly Path<Values>[])[] = [
  ['organizationId', 'name'],
  ['handle'],
  ['countryCode', 'currencyCode', 'timezone', 'defaultLocale'],
];

const STEP_KEYS = ['name', 'address', 'region'] as const;

function stepOf(field: string): number {
  const index = STEPS.findIndex((fields) => fields.some((name) => name === field));
  return index === -1 ? 0 : index;
}

/** The organizations where the user may create stores, and how many each may still have. */
function organizationsOf(me: Me) {
  return me.organizations
    .filter(({ role }) => role === 'owner' || role === 'admin')
    .map((organization) => {
      const stores = me.stores.filter(
        (store) => store.organizationId === organization.id && !store.isDevelopment,
      );
      // An organization may have as many stores as the largest plan among them (product vision §9).
      const limits = stores.map((store) => store.entitlements['stores.max']);
      const limit =
        limits.length === 0
          ? undefined
          : limits.includes(null)
            ? null
            : Math.max(...(limits as number[]));
      return { ...organization, stores: stores.length, limit };
    });
}

function CreateStorePage(): JSX.Element {
  const { api } = Route.useRouteContext();
  const { development } = Route.useSearch();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const t = useTranslations('admin.createStore');
  return (
    <AppShell api={api} me={me} store={null}>
      <div className="flex w-full max-w-2xl flex-col gap-6 self-center">
        <PageHeader
          title={t(development === undefined ? 'title' : 'developmentTitle')}
          description={t(development === undefined ? 'description' : 'developmentDescription')}
        />
        {canCreateStores(me) ? (
          <Wizard me={me} development={development} />
        ) : (
          <Banner
            tone="warning"
            title={t('notAllowedTitle')}
            description={t('notAllowedDescription')}
          />
        )}
      </div>
    </AppShell>
  );
}

function Wizard({
  me,
  development,
}: {
  readonly me: Me;
  /** The partner a development store is for; an ordinary store without one. */
  readonly development: string | undefined;
}): JSX.Element {
  const t = useTranslations('admin.createStore');
  const locale = useLocale();
  const { api, ids } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const describeError = useDescribeError('admin.createStore.errors');
  const describeFailure = useDescribeFailure();
  const organizations = useMemo(() => organizationsOf(me), [me]);
  const [step, setStep] = useState(0);
  const [limitReached, setLimitReached] = useState<number | null>(null);
  const defaults = useMemo(
    () => regionalDefaults(navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone),
    [],
  );
  const form = useForm<Values, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      organizationId: development ?? organizations[0]?.id ?? '',
      isDevelopment: development !== undefined,
      name: '',
      handle: '',
      ...defaults,
    },
  });
  // Suggestions until the user chooses: a handle from the name, the currency of the country.
  useEffect(() => {
    const subscription = form.watch((values, { name }) => {
      if (name === 'name' && !form.getFieldState('handle').isDirty) {
        form.setValue('handle', suggestHandle(values.name ?? ''));
      }
      if (name === 'countryCode' && !form.getFieldState('currencyCode').isDirty) {
        const currency = currencyOf(values.countryCode ?? '');
        if (currency !== undefined) form.setValue('currencyCode', currency);
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [form]);
  const countries = useMemo(() => countryOptions(locale), [locale]);
  const currencies = useMemo(() => currencyOptions(locale), [locale]);
  const languages = useMemo(() => languageOptions(locale), [locale]);
  const timeZones = useMemo(() => timeZoneOptions(), []);
  const organizationId = form.watch('organizationId');
  const organization = organizations.find(({ id }) => id === organizationId);
  const atLimit =
    development === undefined &&
    organization?.limit !== undefined &&
    organization.limit !== null &&
    organization.stores >= organization.limit;
  const handle = form.watch('handle');
  const rootError = form.formState.errors.root?.message;

  const create = useMutation({
    mutationFn: ({ organizationId: orgId, ...body }: z.output<typeof schema>) =>
      api.createStore({
        params: { orgId },
        body,
        // A new key for each submission: a retried submission is a new request (API design §6.2).
        idempotencyKey: ids.next(),
      }),
    meta: { failures: 'local' },
    onSuccess: async (store) => {
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      // The store is created: nothing is left unsaved.
      await navigate({
        to: '/stores/$storeId/welcome',
        params: { storeId: store.id },
        ignoreBlocker: true,
      });
    },
    onError: (error) => {
      const code = problemCodeOf(error);
      if (code === 'plan_limit_exceeded') {
        const limit = problemMeta(error, 'limit');
        setLimitReached(typeof limit === 'number' ? limit : 0);
        return;
      }
      if (code === 'conflict' && problemMeta(error, 'field') === 'handle') {
        form.setError('handle', { type: 'taken' }, { shouldFocus: true });
        setStep(stepOf('handle'));
        return;
      }
      if (code === 'validation_error') {
        const fields = STEPS.flat();
        const rest = applyFieldIssues(error, form.setError, fields);
        const first = Object.keys(form.formState.errors)[0];
        if (first !== undefined) setStep(stepOf(first));
        if (rest.length === 0) return;
      }
      form.setError('root', { message: describeFailure(error) });
    },
  });

  async function next(): Promise<void> {
    const valid = await form.trigger([...(STEPS[step] ?? [])], { shouldFocus: true });
    if (valid) setStep((current) => Math.min(current + 1, STEPS.length - 1));
  }

  return (
    <>
      <UnsavedChanges when={form.formState.isDirty && !create.isPending && !create.isSuccess} />
      <ol className="flex flex-wrap gap-2 text-sm" aria-label={t('progress')}>
        {STEP_KEYS.map((key, index) => (
          <li
            key={key}
            aria-current={index === step ? 'step' : undefined}
            className="rounded-full border border-border px-3 py-1 text-fg-muted aria-[current=step]:border-accent aria-[current=step]:font-semibold aria-[current=step]:text-fg"
          >
            {t('stepLabel', { number: index + 1, total: STEPS.length, name: t(`steps.${key}`) })}
          </li>
        ))}
      </ol>
      {atLimit && organization.limit !== null && organization.limit !== undefined ? (
        <Banner
          tone="warning"
          title={t('limitNearTitle', { limit: organization.limit })}
          description={t('limitDescription')}
        />
      ) : null}
      {limitReached === null ? null : (
        <Banner
          tone="danger"
          title={t('limitReachedTitle', { limit: limitReached })}
          description={t('limitDescription')}
        />
      )}
      {rootError === undefined ? null : <Banner tone="danger" title={rootError} />}
      <Form
        form={form}
        describeError={describeError}
        className="rounded-lg border border-border bg-surface-raised shadow-sm p-4 md:p-5"
        onSubmit={(event) => {
          if (step < STEPS.length - 1) {
            event.preventDefault();
            void next();
            return;
          }
          void form.handleSubmit((values) => {
            create.mutate(values);
          })(event);
        }}
      >
        <h2 className="text-base font-semibold">{t(`steps.${STEP_KEYS[step] ?? 'name'}`)}</h2>
        {step === 0 ? (
          <>
            {organizations.length > 1 && development === undefined ? (
              <SelectField
                name="organizationId"
                label={t('organization')}
                options={organizations.map(({ id, name }) => ({ value: id, label: name }))}
              />
            ) : null}
            <TextField
              name="name"
              label={t('name')}
              description={t('nameHelp')}
              autoComplete="organization"
            />
          </>
        ) : null}
        {step === 1 ? (
          <>
            <TextField
              name="handle"
              label={t('handle')}
              description={t('handleHelp')}
              autoComplete="off"
              spellCheck={false}
            />
            <p className="text-sm">
              {t('addressPreview', {
                address: `${handle === '' ? '…' : handle}.${env.VITE_STORES_DOMAIN}`,
              })}
            </p>
          </>
        ) : null}
        {step === 2 ? (
          <>
            <SelectField
              name="countryCode"
              label={t('country')}
              placeholder={t('choose')}
              options={countries}
            />
            <SelectField
              name="currencyCode"
              label={t('currency')}
              placeholder={t('choose')}
              options={currencies}
              description={t('currencyHelp')}
            />
            <SelectField
              name="timezone"
              label={t('timezone')}
              placeholder={t('choose')}
              options={timeZones}
            />
            <SelectField
              name="defaultLocale"
              label={t('language')}
              placeholder={t('choose')}
              options={languages}
              description={t('languageHelp')}
            />
          </>
        ) : null}
        <div className="flex flex-wrap justify-between gap-2">
          {step === 0 ? (
            <span />
          ) : (
            <Button
              variant="secondary"
              onClick={() => {
                setStep((current) => Math.max(current - 1, 0));
              }}
            >
              {t('back')}
            </Button>
          )}
          <Button type="submit" disabled={create.isPending}>
            {step < STEPS.length - 1 ? t('next') : t('create')}
          </Button>
        </div>
      </Form>
    </>
  );
}
