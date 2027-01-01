// Where shoppers can collect their orders, and where the store brings them itself (FUL-004), under
// the zones of Settings → Shipping & delivery.
import { DELIVERY_OPTION_KINDS, DELIVERY_OPTIONS_MAX } from '@sb/contracts';
import { isCurrencyCode, money } from '@sb/core';
import { countryOptions } from '@sb/i18n';
import { Badge, Button, Skeleton } from '@sb/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, deliveryOptionsQuery, type MeStore } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { messageKeyOf } from '../errors.ts';
import { type Deletion, LoadFailed } from '../settings/settings-page.tsx';
import { can } from '../shell/navigation.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import { DeliveryOptionDialog } from './delivery-option-dialog.tsx';
import type { DeliveryKind, DeliveryOption, MoneyConventions } from './delivery-option-form.ts';

export function DeliveryOptions({
  api,
  store,
  storeCountry,
  conventions,
  onDelete,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly storeCountry: string;
  readonly conventions: MoneyConventions;
  readonly onDelete: (deletion: Deletion) => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.shipping');
  const queryClient = useQueryClient();
  const query = deliveryOptionsQuery(api, store.id);
  const options = useQuery(query);
  const [editing, setEditing] = useState<{
    readonly kind: DeliveryKind;
    readonly option: DeliveryOption | null;
  } | null>(null);
  const editable = can(store, 'settings:write');
  if (options.isPending) return <Skeleton className="h-32 w-full" />;
  if (options.isError) {
    return (
      <LoadFailed
        title={t('loadFailed')}
        retryLabel={t('retry')}
        error={options.error}
        retry={() => void options.refetch()}
      />
    );
  }
  const all = options.data.data;
  return (
    <>
      {DELIVERY_OPTION_KINDS.map((kind) => {
        const word = messageKeyOf(kind);
        const ofKind = all.filter((option) => option.kind === kind);
        return (
          <Section
            key={kind}
            title={t(`options.${word}`)}
            description={t(`optionsHelp.${word}`)}
            actions={
              editable && all.length < DELIVERY_OPTIONS_MAX ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setEditing({ kind, option: null });
                  }}
                >
                  {t(`option.add.${word}`)}
                </Button>
              ) : null
            }
          >
            {ofKind.length === 0 ? (
              <p className="text-sm text-fg-muted">{t(`noOptions.${word}`)}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {ofKind.map((option) => (
                  <Option
                    key={option.id}
                    option={option}
                    conventions={conventions}
                    editable={editable}
                    onEdit={() => {
                      setEditing({ kind, option });
                    }}
                    onDelete={() => {
                      onDelete({
                        title: t('deleteOptionTitle', { name: option.name }),
                        description: t('deleteOptionDescription'),
                        run: async () => {
                          await api.deleteDeliveryOption({
                            params: { storeId: store.id, deliveryOptionId: option.id },
                          });
                          await queryClient.invalidateQueries({ queryKey: query.queryKey });
                        },
                      });
                    }}
                  />
                ))}
              </ul>
            )}
          </Section>
        );
      })}
      {editing === null ? null : (
        <DeliveryOptionDialog
          api={api}
          storeId={store.id}
          kind={editing.kind}
          option={editing.option}
          storeCountry={storeCountry}
          conventions={conventions}
          onSaved={() => queryClient.invalidateQueries({ queryKey: query.queryKey })}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

function Option({
  option,
  conventions: { currency, locale },
  editable,
  onEdit,
  onDelete,
}: {
  readonly option: DeliveryOption;
  readonly conventions: MoneyConventions;
  readonly editable: boolean;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.shipping');
  const formatters = useStoreFormatters();
  const { name, price, isActive, instructions, countryCode, cities, postalPrefixes } = option;
  const text = (amount: number) =>
    isCurrencyCode(currency) ? formatters.money(money(amount, currency)) : '';
  const list = new Intl.ListFormat(locale, { type: 'unit' });
  const country = countryOptions(locale).find(({ value }) => value === countryCode)?.label;
  const area = [
    ...(cities.length === 0 ? [] : [list.format(cities)]),
    ...(postalPrefixes.length === 0
      ? []
      : [t('postalPrefixes', { prefixes: list.format(postalPrefixes) })]),
    ...(country === undefined ? [] : [country]),
  ];
  return (
    <li className="flex flex-wrap items-start gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <span className="font-medium break-words">
          {name}
          {isActive ? null : <Badge className="ms-2">{t('inactive')}</Badge>}
        </span>
        <span>
          {price.amount === 0 ? t('free') : text(price.amount)}
          {option.minOrderAmount === 0
            ? null
            : ` · ${t('conditions.orderFrom', { min: text(option.minOrderAmount) })}`}
        </span>
        {area.length === 0 ? null : <span className="text-fg-muted">{area.join(' · ')}</span>}
        {instructions === '' ? null : (
          <span className="break-words whitespace-pre-line text-fg-muted">{instructions}</span>
        )}
      </div>
      {editable ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" aria-label={t('editOptionNamed', { name })} onClick={onEdit}>
            {t('edit')}
          </Button>
          <Button
            variant="danger-outline"
            aria-label={t('deleteOptionNamed', { name })}
            onClick={onDelete}
          >
            {t('delete')}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
