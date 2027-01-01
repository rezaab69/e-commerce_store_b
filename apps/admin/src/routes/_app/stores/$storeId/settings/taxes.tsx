import { ApiError } from '@sb/api-client';
import { TaxSettings } from '@sb/contracts';
import { regionName } from '@sb/core/addresses';
import { countryOptions } from '@sb/i18n';
import {
  Button,
  CheckboxField,
  Form,
  LoadingState,
  SaveBar,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import { type Answer, taxRatesQuery, taxSettingsQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { UnsavedChanges } from '../../../../../components/unsaved-changes.tsx';
import { problemCodeOf, useDescribeError, useDescribeFailure } from '../../../../../errors.ts';
import {
  DeleteDialog,
  type Deletion,
  LoadFailed,
  SettingsHeader,
} from '../../../../../settings/settings-page.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreDetails } from '../../../../../stores/use-store-formatters.ts';
import { TaxRateDialog } from '../../../../../taxes/tax-rate-dialog.tsx';
import { percentText, type TaxRate } from '../../../../../taxes/tax-rate-form.ts';
import { useCurrentStore } from '../route.tsx';

/** Settings → Taxes (TAX-001, TAX-002, P4.4.5). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/taxes')({
  component: TaxesPage,
});

type Settings = Answer<'getTaxSettings'>;
type SettingsValues = Omit<Settings, 'version'>;

const FORM_ID = 'tax-settings';

const valuesOf = ({ pricesIncludeTax, taxShipping }: Settings): SettingsValues => ({
  pricesIncludeTax,
  taxShipping,
});

function TaxesPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="settings:read">
      <Taxes />
    </RequirePermission>
  );
}

function Taxes(): JSX.Element {
  const t = useTranslations('admin.settings.taxes');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const settings = useQuery(taxSettingsQuery(api, store.id));
  const editable = can(store, 'settings:write');
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
      <SettingsHeader
        storeId={store.id}
        title={t('title')}
        description={editable ? t('description') : t('readOnly')}
      />
      {settings.isPending ? (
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
        <SettingsForm settings={settings.data} editable={editable} />
      )}
      <Rates editable={editable} />
    </div>
  );
}

function SettingsForm({
  settings,
  editable,
}: {
  readonly settings: Settings;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.settings.taxes');
  const store = useCurrentStore();
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const describeError = useDescribeError('admin.settings.taxes.errors');
  const describeFailure = useDescribeFailure();
  const [version, setVersion] = useState(settings.version);
  const form = useForm<SettingsValues>({ defaultValues: valuesOf(settings) });
  const { isDirty } = form.formState;
  const save = useMutation({
    mutationFn: (body: SettingsValues) =>
      api.updateTaxSettings({ params: { storeId: store.id }, body, expectedVersion: version }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      queryClient.setQueryData(taxSettingsQuery(api, store.id).queryKey, saved);
      setVersion(saved.version);
      form.reset(valuesOf(saved));
      toast({ title: t('saved'), tone: 'success' });
      // The store's groups of settings share one version.
      await queryClient.invalidateQueries({
        queryKey: ['stores', store.id, 'settings'],
        predicate: ({ queryKey }) => queryKey[3] !== 'taxes',
      });
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = TaxSettings.safeParse(error.current);
        // Two choices, both on the screen: saving again, at the version there now, resolves it.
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
          void form.handleSubmit((body) => {
            save.mutate(body);
          })(event)
        }
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <Section title={t('calculation')}>
            <CheckboxField
              name="pricesIncludeTax"
              label={t('fields.pricesIncludeTax')}
              description={t('pricesIncludeTaxHelp')}
            />
            <CheckboxField
              name="taxShipping"
              label={t('fields.taxShipping')}
              description={t('taxShippingHelp')}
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

function Rates({ editable }: { readonly editable: boolean }): JSX.Element {
  const t = useTranslations('admin.settings.taxes');
  const store = useCurrentStore();
  const { api, queryClient } = Route.useRouteContext();
  const locale = useLocale();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const rates = useQuery(taxRatesQuery(api, store.id));
  const storeCountry = useStoreDetails().data?.countryCode;
  const countries = useMemo(
    () => new Map(countryOptions(locale).map(({ value, label }) => [value, label])),
    [locale],
  );
  /** The rate being edited, `new` for one being added. */
  const [editing, setEditing] = useState<TaxRate | 'new' | null>(null);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: taxRatesQuery(api, store.id).queryKey });
  const remove = useMutation({
    mutationFn: ({ run }: Deletion) => run(),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await refresh();
      toast({ title: t('deleted'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: () => {
      setDeletion(null);
    },
  });
  const placeOf = ({ countryCode, regionCode }: TaxRate) => {
    const country = countries.get(countryCode) ?? countryCode;
    if (regionCode === '') return country;
    return new Intl.ListFormat(locale, { type: 'unit' }).format([
      country,
      regionName(countryCode, regionCode, locale),
    ]);
  };
  return (
    <Section
      title={t('rates')}
      description={t('ratesDescription')}
      actions={
        editable ? (
          <Button
            variant="secondary"
            disabled={storeCountry === undefined}
            onClick={() => {
              setEditing('new');
            }}
          >
            {t('addRate')}
          </Button>
        ) : null
      }
    >
      {rates.isPending ? (
        <LoadingState label={t('ratesLoading')}>
          <Skeleton className="h-20 w-full" />
        </LoadingState>
      ) : rates.isError ? (
        <LoadFailed
          title={t('loadFailed')}
          retryLabel={t('retry')}
          error={rates.error}
          retry={() => void rates.refetch()}
        />
      ) : rates.data.length === 0 ? (
        <p className="text-sm">{t('noRates')}</p>
      ) : (
        <Table>
          <TableCaption className="sr-only">{t('rates')}</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col">{t('columns.place')}</TableHead>
              <TableHead scope="col">{t('columns.name')}</TableHead>
              <TableHead scope="col">{t('columns.rate')}</TableHead>
              {editable ? (
                <TableHead scope="col">
                  <span className="sr-only">{t('columns.actions')}</span>
                </TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rates.data.map((rate) => {
              const named = { name: rate.name, place: placeOf(rate) };
              return (
                <TableRow key={rate.id}>
                  <TableCell className="font-medium">{named.place}</TableCell>
                  <TableCell>{rate.name}</TableCell>
                  <TableCell>{`${percentText(rate.rate, locale)}%`}</TableCell>
                  {editable ? (
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="secondary"
                          aria-label={t('editNamed', named)}
                          onClick={() => {
                            setEditing(rate);
                          }}
                        >
                          {t('edit')}
                        </Button>
                        <Button
                          variant="secondary"
                          aria-label={t('deleteNamed', named)}
                          onClick={() => {
                            setDeletion({
                              title: t('deleteTitle', named),
                              description: t('deleteDescription'),
                              run: () =>
                                api.deleteTaxRate({
                                  params: { storeId: store.id, taxRateId: rate.id },
                                }),
                            });
                          }}
                        >
                          {t('delete')}
                        </Button>
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <p className="text-sm text-fg-muted">{t('exempt')}</p>
      {editing === null ? null : (
        <TaxRateDialog
          api={api}
          storeId={store.id}
          rate={editing === 'new' ? null : editing}
          storeCountry={storeCountry ?? ''}
          onSaved={refresh}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <DeleteDialog
        deletion={deletion}
        pending={remove.isPending}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        onConfirm={remove.mutate}
        onClose={() => {
          setDeletion(null);
        }}
      />
    </Section>
  );
}
