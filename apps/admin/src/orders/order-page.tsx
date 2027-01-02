// An order's page (UX §4 "Orders"; ORD-002, ORD-003, ORD-005, TAX-003; P4.8.5): what was sold and
// what it came to, whose it is and where it goes, its payments and its timeline, and what staff can
// do with it now, which the API says. What was sent and given back is in `after-sale-sections.tsx`.
import { ORDER_DOCUMENT_TYPES } from '@sb/contracts';
import { addressLines } from '@sb/core/addresses';
import { countryOptions } from '@sb/i18n';
import { Badge, Banner, Button, ConfirmDialog, Page, PageHeader, useToast } from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import { type JSX, type ReactNode, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import type { AdminApi, MeStore, Order } from '../api.ts';
import { saveFile } from '../components/save-file.ts';
import { Section } from '../catalog/section.tsx';
import { messageKeyOf, problemCodeOf, useDescribeFailure } from '../errors.ts';
import { MetafieldsSection } from '../metafields/metafields-section.tsx';
import { can } from '../shell/navigation.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import { Refunds, Shipments } from './after-sale-sections.tsx';
import { CancelOrderDialog } from './cancel-order-dialog.tsx';
import { Disputes, RiskWarning } from './disputes.tsx';
import { FulfillDialog } from './fulfill-dialog.tsx';
import { FINANCIAL_TONES, FULFILLMENT_TONES, moneyText, STATUS_TONES } from './order-text.ts';
import { OrderTags } from './order-tags.tsx';
import { OrderTimeline } from './order-timeline.tsx';
import { RefundDialog } from './refund-dialog.tsx';
import { type Ids, useOrderChanged } from './use-order-changed.ts';

export function OrderPage({
  api,
  ids,
  store,
  order,
}: {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  readonly order: Order;
}): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const tOrders = useTranslations('admin.orders');
  const formatters = useStoreFormatters();
  const editable = can(store, 'orders:write');
  const pending = order.refunds.find(({ status }) => status === 'pending');
  return (
    <Page width="editor">
      <PageHeader
        title={t('title', { name: order.name })}
        description={t('placed', { date: formatters.dateTime(new Date(order.placedAt)) })}
        back={
          <Link
            to="/stores/$storeId/orders"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('back')}
          </Link>
        }
        actions={<OrderActions api={api} ids={ids} store={store} order={order} />}
      />
      <ul aria-label={t('statuses')} className="flex flex-wrap gap-2">
        <li>
          <Badge tone={STATUS_TONES[order.status]}>{tOrders(`statuses.${order.status}`)}</Badge>
        </li>
        <li>
          <Badge tone={FINANCIAL_TONES[order.financialStatus]}>
            {tOrders(`financial.${messageKeyOf(order.financialStatus)}`)}
          </Badge>
        </li>
        <li>
          <Badge tone={FULFILLMENT_TONES[order.fulfillmentStatus]}>
            {tOrders(`fulfillment.${messageKeyOf(order.fulfillmentStatus)}`)}
          </Badge>
        </li>
      </ul>
      {pending === undefined ? null : (
        <Banner title={t('refundPending', { amount: moneyText(formatters, pending.amount) })} />
      )}
      <HeldPayment order={order} />
      <RiskWarning order={order} />
      {order.test ? <Banner tone="warning" title={t('testTitle')} /> : null}
      {order.cancelledAt === null || order.cancelReason === null ? null : (
        <Banner
          title={t('cancelledTitle', { date: formatters.dateTime(new Date(order.cancelledAt)) })}
          description={[
            t(`reasons.${messageKeyOf(order.cancelReason)}`),
            ...(order.financialStatus === 'paid' ? [t('stillPaid')] : []),
          ].join(' ')}
        />
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Items order={order} />
          <Shipments api={api} store={store} order={order} />
          <Payment order={order} />
          <Disputes api={api} ids={ids} store={store} order={order} />
          <Refunds order={order} />
          <MetafieldsSection api={api} store={store} ownerType="order" ownerId={order.id} />
          <OrderTimeline
            api={api}
            store={store}
            orderId={order.id}
            version={order.version}
            editable={editable}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <CustomerSection store={store} order={order} />
          <Documents api={api} store={store} order={order} />
          {order.note === '' && order.attributes.length === 0 ? null : (
            <Section title={t('shopperNote')}>
              {order.note === '' ? null : (
                <p className="text-sm break-words whitespace-pre-wrap">{order.note}</p>
              )}
              <Properties of={order.attributes} />
            </Section>
          )}
          <OrderTags api={api} store={store} order={order} editable={editable} />
        </div>
      </div>
    </Page>
  );
}

type PlainAction = Extract<
  Order['actions'][number],
  'archive' | 'unarchive' | 'mark_paid' | 'capture' | 'void'
>;

/** What is asked about before it is done: none of it can be undone. */
type AskedAction = Extract<PlainAction, 'mark_paid' | 'capture' | 'void'>;

const ASKED_ACTIONS = ['mark_paid', 'capture', 'void'] as const satisfies readonly AskedAction[];

/** The permission of each action (API design §5). */
const NEEDS = {
  cancel: 'orders:write',
  archive: 'orders:write',
  unarchive: 'orders:write',
  mark_paid: 'orders:write',
  fulfill: 'orders:fulfill',
  refund: 'orders:refund',
  capture: 'orders:write',
  void: 'orders:write',
} as const satisfies Record<Order['actions'][number], string>;

function OrderActions({
  api,
  ids,
  store,
  order,
}: {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  readonly order: Order;
}): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const formatters = useStoreFormatters();
  const describeFailure = useDescribeFailure();
  const changed = useOrderChanged(api, store.id);
  const [asking, setAsking] = useState<
    'cancel' | AskedAction | 'fulfill' | 'refund' | 'refund_all' | null
  >(null);
  const act = useMutation({
    mutationFn: (action: PlainAction) => {
      const request = {
        params: { storeId: store.id, orderId: order.id },
        idempotencyKey: ids.next(),
      };
      switch (action) {
        case 'mark_paid':
          return api.markOrderPaid(request);
        case 'capture':
          return api.captureOrderPayment(request);
        case 'void':
          return api.voidOrderPayment(request);
        case 'archive':
          return api.archiveOrder(request);
        case 'unarchive':
          return api.unarchiveOrder(request);
      }
    },
    meta: { failures: 'local' },
    onSuccess: async (saved, action) => {
      setAsking(null);
      toast({ title: t(`done.${messageKeyOf(action)}`), tone: 'success' });
      await changed(saved);
    },
    onError: (error) => {
      setAsking(null);
      // Somebody else was faster: what can be done now is on the order as it is.
      const stale = problemCodeOf(error) === 'conflict';
      if (stale) {
        void queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'orders', order.id] });
      }
      toast({
        title: t('actionFailed'),
        description: stale ? t('changedMeanwhile') : describeFailure(error),
        tone: 'danger',
      });
    },
  });
  const offers = (action: Order['actions'][number]) =>
    order.actions.includes(action) && can(store, NEEDS[action]);
  const close = () => {
    setAsking(null);
  };
  return (
    <div className="flex flex-wrap gap-2">
      {offers('cancel') ? (
        <Button
          variant="danger-outline"
          disabled={act.isPending}
          onClick={() => {
            setAsking('cancel');
          }}
        >
          {t('cancelOrder')}
        </Button>
      ) : null}
      {(['archive', 'unarchive'] as const).filter(offers).map((action) => (
        <Button
          key={action}
          variant="secondary"
          disabled={act.isPending}
          onClick={() => {
            act.mutate(action);
          }}
        >
          {t(action)}
        </Button>
      ))}
      {offers('refund') ? (
        <Button
          variant="secondary"
          disabled={act.isPending}
          onClick={() => {
            setAsking('refund');
          }}
        >
          {t('refund')}
        </Button>
      ) : null}
      {offers('fulfill') ? (
        <Button
          variant={offers('mark_paid') || offers('capture') ? 'secondary' : 'primary'}
          disabled={act.isPending}
          onClick={() => {
            setAsking('fulfill');
          }}
        >
          {t('fulfill')}
        </Button>
      ) : null}
      {offers('void') ? (
        <Button
          variant="secondary"
          disabled={act.isPending}
          onClick={() => {
            setAsking('void');
          }}
        >
          {t('void')}
        </Button>
      ) : null}
      {(['mark_paid', 'capture'] as const).filter(offers).map((action) => (
        <Button
          key={action}
          disabled={act.isPending}
          onClick={() => {
            setAsking(action);
          }}
        >
          {t(messageKeyOf(action))}
        </Button>
      ))}
      {ASKED_ACTIONS.map((action) => (
        <ConfirmDialog
          key={action}
          open={asking === action}
          onOpenChange={close}
          tone={action === 'void' ? 'danger' : 'primary'}
          title={t(`${messageKeyOf(action)}Title`, { name: order.name })}
          description={t(`${messageKeyOf(action)}Description`, {
            total: moneyText(formatters, order.total),
          })}
          confirmLabel={t(messageKeyOf(action))}
          cancelLabel={t('keep')}
          closeLabel={tDialog('close')}
          pending={act.isPending}
          onConfirm={() => {
            act.mutate(action);
          }}
        />
      ))}
      {asking === 'cancel' ? (
        <CancelOrderDialog
          api={api}
          ids={ids}
          store={store}
          order={order}
          canRefund={offers('refund')}
          onClose={(isRefundNext) => {
            setAsking(isRefundNext ? 'refund_all' : null);
          }}
        />
      ) : null}
      {asking === 'fulfill' ? (
        <FulfillDialog api={api} ids={ids} store={store} order={order} onClose={close} />
      ) : null}
      {(asking === 'refund' || asking === 'refund_all') && order.actions.includes('refund') ? (
        <RefundDialog
          api={api}
          ids={ids}
          store={store}
          order={order}
          everything={asking === 'refund_all'}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

function Items({ order }: { readonly order: Order }): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const formatters = useStoreFormatters();
  const { totals } = order;
  const text = (amount: Order['total']) => moneyText(formatters, amount);
  return (
    <Section title={t('items')}>
      <ul className="flex flex-col divide-y divide-border">
        {order.lines.map((line) => (
          <li key={line.id} className="flex gap-3 py-3 first:pt-0">
            {line.image === null ? (
              <span
                aria-hidden
                className="size-12 shrink-0 rounded-md border border-border bg-surface-sunken"
              />
            ) : (
              <img
                src={line.image.url}
                alt=""
                className="size-12 shrink-0 rounded-md border border-border object-cover"
              />
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
              <span className="font-medium break-words">{line.title}</span>
              {line.variantTitle === '' ? null : (
                <span className="text-fg-muted">{line.variantTitle}</span>
              )}
              {line.sku === null ? null : (
                <span className="text-fg-muted">
                  {t('sku')} <bdi>{line.sku}</bdi>
                </span>
              )}
              <Properties of={line.properties} />
              {line.discount.amount === 0 ? null : (
                <span className="text-fg-muted">
                  {t('lineDiscount', { amount: text(line.discount) })}
                </span>
              )}
            </div>
            <div className="flex flex-col items-end gap-1 text-sm">
              <span>
                {t('unitTimes', {
                  price: text(line.unitPrice),
                  quantity: formatters.number(line.quantity),
                })}
              </span>
              <span className="font-medium">{text(line.subtotal)}</span>
            </div>
          </li>
        ))}
      </ul>
      <dl className="flex flex-col gap-2 border-t border-border pt-4 text-sm">
        <Amount label={t('subtotal')} value={text(totals.subtotal)} />
        {order.discounts.map((discount) => (
          <Amount
            key={`${discount.code ?? ''}\n${discount.title}`}
            label={t('discount', { title: discount.code ?? discount.title })}
            value={t('minus', { amount: text(discount.amount) })}
          />
        ))}
        {order.shipping === null ? null : (
          <Amount
            label={t(`delivery.${messageKeyOf(order.shipping.method)}`, {
              title: order.shipping.title,
            })}
            value={text(totals.shippingTotal)}
          />
        )}
        {order.taxes.map((tax) => (
          <Amount
            key={`${tax.title}\n${tax.rate}`}
            label={t(totals.taxesIncluded ? 'taxIncluded' : 'tax', {
              title: tax.title,
              rate: formatters.number(Number(tax.rate), { maximumFractionDigits: 4 }),
            })}
            value={text(tax.amount)}
          />
        ))}
        <Amount label={t('total')} value={text(totals.total)} strong />
        {totals.refunded.amount === 0 ? null : (
          <Amount label={t('refunded')} value={t('minus', { amount: text(totals.refunded) })} />
        )}
      </dl>
    </Section>
  );
}

function Amount({
  label,
  value,
  strong = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly strong?: boolean;
}): JSX.Element {
  return (
    <div
      className={strong ? 'flex justify-between gap-4 font-semibold' : 'flex justify-between gap-4'}
    >
      <dt className="break-words">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Properties({
  of,
}: {
  readonly of: readonly { readonly name: string; readonly value: string }[];
}): JSX.Element | null {
  if (of.length === 0) return null;
  return (
    <dl className="flex flex-col gap-0.5 text-sm">
      {of.map(({ name, value }) => (
        <div key={name} className="flex flex-wrap gap-1">
          <dt className="text-fg-muted">{name}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Payment({ order }: { readonly order: Order }): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const formatters = useStoreFormatters();
  return (
    <Section title={t('payment')}>
      <p className="text-sm">
        {order.payment === null ? t('nothingToPay') : t('paysWith', { name: order.payment.name })}
      </p>
      {order.transactions.length === 0 ? (
        order.payment === null ? null : (
          <p className="text-sm text-fg-muted">{t('noTransactions')}</p>
        )
      ) : (
        <ul aria-label={t('transactions')} className="flex flex-col divide-y divide-border">
          {order.transactions.map((transaction) => (
            <li key={transaction.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  {t(`kinds.${transaction.kind}`)}
                  {transaction.status === 'success' ? null : (
                    <Badge tone={transaction.status === 'failure' ? 'danger' : 'warning'}>
                      {t(`transactionStatuses.${transaction.status}`)}
                    </Badge>
                  )}
                </span>
                <span className="text-fg-muted">
                  {formatters.dateTime(new Date(transaction.processedAt))}
                </span>
                <span className="break-all text-fg-muted">
                  {transaction.providerRef === '' ? (
                    t('recordedByStaff')
                  ) : (
                    <>
                      {t('reference')} <bdi>{transaction.providerRef}</bdi>
                    </>
                  )}
                </span>
              </div>
              <span className="font-medium">{moneyText(formatters, transaction.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** A payment that is held and not taken yet (PAY-009): until when, or what was asked about it. */
function HeldPayment({ order }: { readonly order: Order }): JSX.Element | null {
  const t = useTranslations('admin.orders.page');
  const formatters = useStoreFormatters();
  if (order.financialStatus !== 'authorized') return null;
  if (order.paymentAction !== null) return <Banner title={t(`${order.paymentAction}Pending`)} />;
  return (
    <Banner
      title={t('held', { total: moneyText(formatters, order.total) })}
      {...(order.captureBefore === null
        ? {}
        : {
            description: t('heldUntil', {
              date: formatters.dateTime(new Date(order.captureBefore)),
            }),
          })}
    />
  );
}

/** The invoice and the packing slip, as files (ORD-006). */
function Documents({
  api,
  store,
  order,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly order: Order;
}): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const make = useMutation({
    mutationFn: (documentType: (typeof ORDER_DOCUMENT_TYPES)[number]) =>
      api.createOrderDocument({ params: { storeId: store.id, orderId: order.id, documentType } }),
    meta: { failures: 'local' },
    onSuccess: ({ filename, contentType, content }) => {
      saveFile(filename, contentType, content);
    },
    onError: (error) => {
      toast({ title: t('documentFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <Section title={t('documents')}>
      <div className="flex flex-wrap gap-2">
        {ORDER_DOCUMENT_TYPES.map((type) => (
          <Button
            key={type}
            variant="secondary"
            disabled={make.isPending}
            onClick={() => {
              make.mutate(type);
            }}
          >
            {t(`documentTypes.${messageKeyOf(type)}`)}
          </Button>
        ))}
      </div>
    </Section>
  );
}

function CustomerSection({
  store,
  order,
}: {
  readonly store: MeStore;
  readonly order: Order;
}): JSX.Element {
  const t = useTranslations('admin.orders.page');
  const { customerId, customerName, email, phone } = order;
  const name = customerName === '' ? email : customerName;
  return (
    <Section title={t('customer')}>
      <div className="flex flex-col gap-1 text-sm break-words">
        {customerId !== null && can(store, 'customers:read') ? (
          <Link
            to="/stores/$storeId/customers/$customerId"
            params={{ storeId: store.id, customerId }}
            className="text-link"
          >
            {name}
          </Link>
        ) : (
          <span className="font-medium">{name}</span>
        )}
        <a href={`mailto:${email}`} className="text-link">
          <bdi>{email}</bdi>
        </a>
        {phone === '' ? null : <bdi>{phone}</bdi>}
      </div>
      {order.shippingAddress === null ? null : (
        <Part title={t('shippingAddress')}>
          <AddressText address={order.shippingAddress} />
        </Part>
      )}
      {order.shippingAddress === null && order.billingAddress === null ? null : (
        <Part title={t('billingAddress')}>
          {order.billingAddress === null ? (
            <p className="text-sm text-fg-muted">{t('sameAddress')}</p>
          ) : (
            <AddressText address={order.billingAddress} />
          )}
        </Part>
      )}
    </Section>
  );
}

function Part({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </div>
  );
}

function AddressText({
  address,
}: {
  readonly address: NonNullable<Order['shippingAddress']>;
}): JSX.Element {
  const locale = useLocale();
  const { firstName, lastName, countryCode } = address;
  const country = countryOptions(locale).find(({ value }) => value === countryCode)?.label;
  const lines = addressLines({ ...address, name: `${firstName} ${lastName}`.trim() }, locale);
  return (
    <address className="text-sm break-words whitespace-pre-line not-italic">
      {[...lines, country ?? countryCode].join('\n')}
    </address>
  );
}
