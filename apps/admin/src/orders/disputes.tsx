// What is known of an order's payment beside its money (PAY-010; P8.7.4): the provider's warning,
// and the disputes the shopper's bank has with the merchant. Those a provider reports go on by
// themselves; the others staff record and keep up here.
import { DISPUTE_REASONS, DISPUTE_STATUSES } from '@sb/contracts';
import { isCurrencyCode } from '@sb/core';
import {
  groupedAmountInputOf,
  dateTimeInputOf,
  parseAmountInput,
  parseDateTimeInput,
} from '@sb/i18n';
import { Badge, Banner, Button, Form, SelectField } from '@sb/ui';
import { type JSX, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import type { AdminApi, MeStore, Order } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { applyFieldIssues, messageKeyOf, useDescribeError } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { can } from '../shell/navigation.ts';
import {
  useCurrencyUnit,
  useStoreDetails,
  useStoreFormatters,
} from '../stores/use-store-formatters.ts';
import { moneyText } from './order-text.ts';
import { useOrderAction, useRequestKey } from './use-order-action.ts';
import type { Ids } from './use-order-changed.ts';
import { AmountField } from '../components/amount-field.tsx';
import { DateField } from '../components/date-input.tsx';

type Dispute = Order['disputes'][number];

const TONES = {
  needs_response: 'danger',
  under_review: 'warning',
  won: 'success',
  lost: 'neutral',
} as const satisfies Record<Dispute['status'], string>;

/** Worth a look before anything is sent. */
export function RiskWarning({ order }: { readonly order: Order }): JSX.Element | null {
  const t = useTranslations('admin.orders.disputes');
  if (order.risk === null || order.risk.level === 'normal') return null;
  const reasons = order.risk.reasons.join(', ');
  return (
    <Banner
      tone="warning"
      title={t(`risk.${order.risk.level}`)}
      description={reasons === '' ? t('riskHelp') : t('riskReasons', { reasons })}
    />
  );
}

export function Disputes({
  api,
  ids,
  store,
  order,
}: {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  readonly order: Order;
}): JSX.Element | null {
  const t = useTranslations('admin.orders.disputes');
  const formatters = useStoreFormatters();
  const [shown, setShown] = useState<'new' | Dispute | null>(null);
  // What staff type is in the store's time.
  const timeZone = useStoreDetails().data?.timezone;
  const editable = can(store, 'orders:write') && timeZone !== undefined;
  const isPaid = order.transactions.some(
    ({ kind, status }) => status === 'success' && (kind === 'sale' || kind === 'capture'),
  );
  if (order.disputes.length === 0 && !(editable && isPaid)) return null;
  return (
    <Section title={t('title')}>
      {order.disputes.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('none')}</p>
      ) : (
        <ul aria-label={t('title')} className="flex flex-col divide-y divide-border">
          {order.disputes.map((dispute) => (
            <li key={dispute.id} className="flex flex-col gap-2 py-3 text-sm first:pt-0">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <Badge tone={TONES[dispute.status]}>
                  {t(`statuses.${messageKeyOf(dispute.status)}`)}
                </Badge>
                <span className="font-medium">{moneyText(formatters, dispute.amount)}</span>
              </span>
              <span>{t(`reasons.${messageKeyOf(dispute.reason)}`)}</span>
              <span className="text-fg-muted">
                {t('openedAt', { date: formatters.dateTime(new Date(dispute.openedAt)) })}
              </span>
              {dispute.respondBy === null || dispute.status !== 'needs_response' ? null : (
                <span>
                  {t('respondUntil', { date: formatters.dateTime(new Date(dispute.respondBy)) })}
                </span>
              )}
              {dispute.byHand ? (
                editable ? (
                  <div>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setShown(dispute);
                      }}
                    >
                      {t('change')}
                    </Button>
                  </div>
                ) : null
              ) : (
                <span className="text-fg-muted">{t('ofProvider')}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && isPaid ? (
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setShown('new');
            }}
          >
            {t('record')}
          </Button>
        </div>
      ) : null}
      {shown === null || timeZone === undefined ? null : (
        <DisputeDialog
          api={api}
          ids={ids}
          store={store}
          order={order}
          timeZone={timeZone}
          dispute={shown === 'new' ? null : shown}
          onClose={() => {
            setShown(null);
          }}
        />
      )}
    </Section>
  );
}

interface DisputeValues {
  readonly reason: Dispute['reason'];
  readonly amount: string;
  readonly status: Dispute['status'];
  readonly respondBy: string;
}

function DisputeDialog({
  api,
  ids,
  store,
  order,
  timeZone,
  dispute,
  onClose,
}: {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  readonly order: Order;
  readonly timeZone: string;
  /** `null` for one that is recorded now. */
  readonly dispute: Dispute | null;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.orders.disputes');
  const locale = useLocale();
  const formId = useId();
  const describeError = useDescribeError('admin.orders.disputes.errors');
  const keyOf = useRequestKey(ids);
  const { amount: total, currency } = order.total;
  const unit = useCurrencyUnit(currency);
  const form = useForm<DisputeValues>({
    defaultValues: {
      reason: dispute?.reason ?? 'fraudulent',
      amount: isCurrencyCode(currency) ? groupedAmountInputOf(total, currency, locale) : '',
      status: dispute?.status ?? 'needs_response',
      respondBy:
        typeof dispute?.respondBy === 'string'
          ? dateTimeInputOf(new Date(dispute.respondBy), timeZone)
          : '',
    },
  });
  const params = { storeId: store.id, orderId: order.id };
  const save = useOrderAction({
    api,
    storeId: store.id,
    orderId: order.id,
    run: (send: () => Promise<Order>) => send(),
    done: () => t(dispute === null ? 'recorded' : 'changed'),
    onRefused: (error) =>
      applyFieldIssues(error, form.setError, ['amount', 'status', 'reason', 'respondBy']).length ===
        0 && Object.keys(form.formState.errors).length > 0,
    onClose,
  });
  const submit = form.handleSubmit(({ reason, status, ...typed }) => {
    const until = typed.respondBy === '' ? null : parseDateTimeInput(typed.respondBy, timeZone);
    if (typed.respondBy !== '' && until === null) {
      form.setError('respondBy', { type: 'invalid_date' }, { shouldFocus: true });
      return;
    }
    const respondBy = until?.toISOString() ?? null;
    if (dispute !== null) {
      const { id: disputeId } = dispute;
      save.mutate(() =>
        api.updateOrderDispute({ params: { ...params, disputeId }, body: { status, respondBy } }),
      );
      return;
    }
    const amount = isCurrencyCode(currency)
      ? parseAmountInput(typed.amount, currency, locale)
      : null;
    if (amount === null || amount === 0) {
      form.setError('amount', { type: 'invalid_amount' }, { shouldFocus: true });
      return;
    }
    const body = { reason, status, respondBy, amount: { amount } };
    save.mutate(() => api.recordOrderDispute({ params, body, idempotencyKey: keyOf(body) }));
  });
  return (
    <FormDialog
      title={t(dispute === null ? 'recordTitle' : 'changeTitle')}
      description={t('help')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t('save')}
      cancelLabel={t('back')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={save.isPending} className="contents">
          {dispute === null ? (
            <>
              <SelectField
                name="reason"
                label={t('reason')}
                options={DISPUTE_REASONS.map((value) => ({
                  value,
                  label: t(`reasons.${messageKeyOf(value)}`),
                }))}
              />
              <AmountField
                name="amount"
                label={t('amount', { currency: unit })}
                description={t('amountHelp')}
              />
            </>
          ) : null}
          <SelectField
            name="status"
            label={t('status')}
            options={DISPUTE_STATUSES.map((value) => ({
              value,
              label: t(`statuses.${messageKeyOf(value)}`),
            }))}
          />
          <DateField
            name="respondBy"
            withTime
            label={t('respondBy')}
            description={t('respondByHelp')}
          />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
