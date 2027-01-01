import {
  Badge,
  Button,
  EmptyState,
  LoadingState,
  Page,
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
import { money } from '@sb/core';
import { countryOptions } from '@sb/i18n';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { generalSettingsQuery, shippingZonesQuery } from '../../../../../api.ts';
import { type Units, weightTextOf } from '../../../../../catalog/product-form.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { useDescribeFailure } from '../../../../../errors.ts';
import {
  DeleteDialog,
  type Deletion,
  LoadFailed,
  SettingsHeader,
} from '../../../../../settings/settings-page.tsx';
import { DeliveryOptions } from '../../../../../shipping/delivery-options.tsx';
import { RateDialog } from '../../../../../shipping/rate-dialog.tsx';
import type { ShippingRate, ShippingZone } from '../../../../../shipping/rate-form.ts';
import { ZoneDialog } from '../../../../../shipping/zone-dialog.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import {
  useStoreCurrency,
  useStoreDetails,
  useStoreFormatters,
} from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';
import { TruckIcon } from 'lucide-react';

/** Settings → Shipping & delivery (FUL-001, P4.4.5). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/shipping')({
  component: ShippingPage,
});

/** How many countries a zone names before it counts the rest. */
const COUNTRIES_NAMED = 5;

type Editing =
  | { readonly what: 'zone'; readonly zone: ShippingZone | null }
  | { readonly what: 'rate'; readonly zone: ShippingZone; readonly rate: ShippingRate | null };

function ShippingPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="settings:read">
      <Shipping />
    </RequirePermission>
  );
}

function Shipping(): JSX.Element {
  const t = useTranslations('admin.settings.shipping');
  const store = useCurrentStore();
  const { api, queryClient } = Route.useRouteContext();
  const locale = useLocale();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const zones = useQuery(shippingZonesQuery(api, store.id));
  const general = useQuery(generalSettingsQuery(api, store.id));
  const currency = useStoreCurrency();
  const storeDetails = useStoreDetails().data;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const editable = can(store, 'settings:write');
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: shippingZonesQuery(api, store.id).queryKey });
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
  const failed = [zones, general].find(({ isError }) => isError);
  const addZone = (
    <Button
      onClick={() => {
        setEditing({ what: 'zone', zone: null });
      }}
    >
      {t('addZone')}
    </Button>
  );
  const close = () => {
    setEditing(null);
  };
  let content: JSX.Element;
  if (failed !== undefined) {
    content = (
      <LoadFailed
        title={t('loadFailed')}
        retryLabel={t('retry')}
        error={failed.error}
        retry={() => void failed.refetch()}
      />
    );
  } else if (zones.data === undefined || general.data === undefined || currency === null) {
    content = (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-40 w-full" />
      </LoadingState>
    );
  } else {
    const conventions = { locale, currency, weightUnit: general.data.weightUnit };
    const all = zones.data.data;
    content = (
      <>
        {all.length === 0 ? (
          <EmptyState
            icon={<TruckIcon aria-hidden />}
            title={t('empty')}
            description={t('emptyDescription')}
            {...(editable ? { action: addZone } : {})}
          />
        ) : null}
        {all.map((zone) => (
          <Zone
            key={zone.id}
            zone={zone}
            conventions={conventions}
            editable={editable}
            onEdit={setEditing}
            onDeleteZone={() => {
              setDeletion({
                title: t('deleteZoneTitle', { name: zone.name }),
                description: t('deleteZoneDescription'),
                run: () =>
                  api.deleteShippingZone({
                    params: { storeId: store.id, shippingZoneId: zone.id },
                  }),
              });
            }}
            onDeleteRate={(rate) => {
              setDeletion({
                title: t('deleteRateTitle', { name: rate.name }),
                description: t('deleteRateDescription'),
                run: () =>
                  api.deleteShippingRate({
                    params: { storeId: store.id, shippingRateId: rate.id },
                  }),
              });
            }}
          />
        ))}
        <DeliveryOptions
          api={api}
          store={store}
          storeCountry={storeDetails?.countryCode ?? ''}
          conventions={conventions}
          onDelete={setDeletion}
        />
        {editing?.what === 'zone' ? (
          <ZoneDialog
            api={api}
            storeId={store.id}
            zone={editing.zone}
            zones={all}
            onSaved={refresh}
            onClose={close}
          />
        ) : null}
        {editing?.what === 'rate' ? (
          <RateDialog
            api={api}
            storeId={store.id}
            zone={editing.zone}
            rate={editing.rate}
            conventions={conventions}
            onSaved={refresh}
            onClose={close}
          />
        ) : null}
      </>
    );
  }
  return (
    <Page width="form">
      <SettingsHeader
        storeId={store.id}
        title={t('title')}
        description={editable ? t('description') : t('readOnly')}
        actions={editable && (zones.data?.data.length ?? 0) > 0 ? addZone : undefined}
      />
      {content}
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
    </Page>
  );
}

/** The countries of a zone by name, the first few of many, with how many regions of each. */
function useCountriesText(): (zone: ShippingZone) => string {
  const t = useTranslations('admin.settings.shipping');
  const locale = useLocale();
  const names = useMemo(
    () => new Map(countryOptions(locale).map(({ value, label }) => [value, label])),
    [locale],
  );
  return ({ countries }) => {
    const all = countries
      .map(({ countryCode, regionCodes }) => {
        const country = names.get(countryCode) ?? countryCode;
        return regionCodes.length === 0
          ? country
          : t('someRegions', { country, count: regionCodes.length });
      })
      .toSorted((a, b) => a.localeCompare(b, locale));
    const list = new Intl.ListFormat(locale, { type: 'unit' });
    if (all.length <= COUNTRIES_NAMED + 1) return list.format(all);
    return t('moreCountries', {
      countries: list.format(all.slice(0, COUNTRIES_NAMED)),
      count: all.length - COUNTRIES_NAMED,
    });
  };
}

/** When a rate applies, in words. */
function useConditionText(conventions: Units): (rate: ShippingRate) => string {
  const t = useTranslations('admin.settings.shipping.conditions');
  const formatters = useStoreFormatters();
  const { locale, currency, weightUnit } = conventions;
  return ({ kind, minValue, maxValue }) => {
    const from = minValue === null || minValue === 0 ? null : minValue;
    if (kind === 'flat' || (from === null && maxValue === null)) return t('all');
    const show = (value: number | null) =>
      kind === 'price_based'
        ? formatters.money(money(value ?? 0, currency))
        : `${weightTextOf(value, weightUnit, locale)} ${weightUnit}`;
    const range = { min: show(from), max: show(maxValue) };
    const about = kind === 'price_based' ? 'order' : 'weight';
    if (maxValue === null) return t(`${about}From`, range);
    return from === null ? t(`${about}Below`, range) : t(`${about}Between`, range);
  };
}

function Zone({
  zone,
  conventions,
  editable,
  onEdit,
  onDeleteZone,
  onDeleteRate,
}: {
  readonly zone: ShippingZone;
  readonly conventions: Units;
  readonly editable: boolean;
  readonly onEdit: (editing: Editing) => void;
  readonly onDeleteZone: () => void;
  readonly onDeleteRate: (rate: ShippingRate) => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.shipping');
  const formatters = useStoreFormatters();
  const countriesText = useCountriesText();
  const conditionText = useConditionText(conventions);
  const { currency } = conventions;
  return (
    <Section
      title={zone.name}
      description={countriesText(zone)}
      actions={
        editable ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              aria-label={t('editZoneNamed', { name: zone.name })}
              onClick={() => {
                onEdit({ what: 'zone', zone });
              }}
            >
              {t('edit')}
            </Button>
            <Button
              variant="danger-outline"
              aria-label={t('deleteZoneNamed', { name: zone.name })}
              onClick={onDeleteZone}
            >
              {t('delete')}
            </Button>
          </div>
        ) : null
      }
    >
      {zone.rates.length === 0 ? (
        <p className="text-sm">{t('noRates')}</p>
      ) : (
        <Table stacked>
          <TableCaption className="sr-only">{t('rates', { name: zone.name })}</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col">{t('columns.name')}</TableHead>
              <TableHead scope="col">{t('columns.condition')}</TableHead>
              <TableHead scope="col">{t('columns.price')}</TableHead>
              <TableHead scope="col">{t('columns.estimate')}</TableHead>
              {editable ? (
                <TableHead scope="col">
                  <span className="sr-only">{t('columns.actions')}</span>
                </TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {zone.rates.map((rate) => (
              <TableRow key={rate.id}>
                <TableCell className="font-medium">
                  {rate.name}
                  {rate.isActive ? null : <Badge className="ms-2">{t('inactive')}</Badge>}
                </TableCell>
                <TableCell>{conditionText(rate)}</TableCell>
                <TableCell>
                  {rate.price.amount === 0
                    ? t('free')
                    : formatters.money(money(rate.price.amount, currency))}
                </TableCell>
                <TableCell>{rate.deliveryEstimate}</TableCell>
                {editable ? (
                  <TableCell>
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="secondary"
                        aria-label={t('editRateNamed', { name: rate.name })}
                        onClick={() => {
                          onEdit({ what: 'rate', zone, rate });
                        }}
                      >
                        {t('edit')}
                      </Button>
                      <Button
                        variant="danger-outline"
                        aria-label={t('deleteRateNamed', { name: rate.name })}
                        onClick={() => {
                          onDeleteRate(rate);
                        }}
                      >
                        {t('delete')}
                      </Button>
                    </div>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {editable ? (
        <div>
          <Button
            variant="secondary"
            aria-label={t('addRateNamed', { name: zone.name })}
            onClick={() => {
              onEdit({ what: 'rate', zone, rate: null });
            }}
          >
            {t('addRate')}
          </Button>
        </div>
      ) : null}
    </Section>
  );
}
