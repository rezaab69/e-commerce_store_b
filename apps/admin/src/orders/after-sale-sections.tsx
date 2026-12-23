// What became of an order after the sale (P4.9.4; UX §4 "Orders"): what was sent, with its
// tracking, and what was given back.
import { Badge, Button } from '@sb/ui';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore, Order } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { messageKeyOf } from '../errors.ts';
import { can } from '../shell/navigation.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import { TrackingDialog } from './fulfill-dialog.tsx';
import { moneyText } from './order-text.ts';

export function Shipments({
  api,
  store,
  order,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly order: Order;
}): JSX.Element | null {
  const t = useTranslations('admin.orders.fulfill');
  const formatters = useStoreFormatters();
  const [tracking, setTracking] = useState<Order['fulfillments'][number] | null>(null);
  if (order.fulfillments.length === 0) return null;
  const titles = new Map(order.lines.map((line) => [line.id, line]));
  return (
    <Section title={t('shipments')}>
      <ul aria-label={t('shipments')} className="flex flex-col divide-y divide-border">
        {order.fulfillments.map((fulfillment) => (
          <li key={fulfillment.id} className="flex flex-col gap-2 py-3 text-sm first:pt-0">
            <span className="font-medium">
              {t('sentOn', { date: formatters.dateTime(new Date(fulfillment.shippedAt)) })}
            </span>
            <ul className="flex flex-col gap-0.5">
              {fulfillment.lines.map(({ lineId, quantity }) => (
                <li key={lineId} className="break-words">
                  {t('sentLine', {
                    quantity: formatters.number(quantity),
                    title: titles.get(lineId)?.title ?? '',
                  })}
                </li>
              ))}
            </ul>
            <Tracking of={fulfillment} />
            {can(store, 'orders:fulfill') ? (
              <div>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setTracking(fulfillment);
                  }}
                >
                  {t('editTracking')}
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {tracking === null ? null : (
        <TrackingDialog
          api={api}
          store={store}
          order={order}
          fulfillment={tracking}
          onClose={() => {
            setTracking(null);
          }}
        />
      )}
    </Section>
  );
}

function Tracking({ of }: { readonly of: Order['fulfillments'][number] }): JSX.Element {
  const t = useTranslations('admin.orders.fulfill');
  const { trackingCompany, trackingNumber, trackingUrl } = of;
  if (`${trackingCompany}${trackingNumber}${trackingUrl}` === '') {
    return <span className="text-fg-muted">{t('untracked')}</span>;
  }
  return (
    <span className="flex flex-wrap gap-x-2 text-fg-muted">
      {trackingCompany === '' ? null : <bdi>{trackingCompany}</bdi>}
      {trackingNumber === '' ? null : <bdi className="break-all">{trackingNumber}</bdi>}
      {trackingUrl === '' ? null : (
        <a href={trackingUrl} target="_blank" rel="noopener noreferrer" className="underline">
          {t('follow')}
        </a>
      )}
    </span>
  );
}

const TONES = { pending: 'warning', succeeded: 'success', failed: 'danger' } as const;

export function Refunds({ order }: { readonly order: Order }): JSX.Element | null {
  const t = useTranslations('admin.orders.refund');
  const formatters = useStoreFormatters();
  if (order.refunds.length === 0) return null;
  return (
    <Section title={t('refunds')}>
      <ul aria-label={t('refunds')} className="flex flex-col divide-y divide-border">
        {order.refunds.map((refund) => (
          <li
            key={refund.id}
            className="flex flex-wrap justify-between gap-2 py-3 text-sm first:pt-0"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2">
                {t(`reasons.${messageKeyOf(refund.reason)}`)}
                <Badge tone={TONES[refund.status]}>{t(`statuses.${refund.status}`)}</Badge>
              </span>
              <span className="text-fg-muted">
                {formatters.dateTime(new Date(refund.createdAt))} · {t(`by.${refund.method}`)}
              </span>
              {refund.status === 'failed' ? (
                <span>
                  {t('failed')}
                  {refund.errorCode === null ? null : (
                    <>
                      {' '}
                      <bdi className="text-fg-muted">({refund.errorCode})</bdi>
                    </>
                  )}
                </span>
              ) : null}
              {refund.note === '' ? null : (
                <span className="break-words whitespace-pre-wrap">{refund.note}</span>
              )}
            </div>
            <span className="font-medium">{moneyText(formatters, refund.amount)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
