// Refunding an order in full or in part (PAY-004; P4.9.4). The API says what the chosen units and
// shipping come to, and whether the payment's provider can give the money back; staff may give
// another amount, up to what is left. Where the provider cannot, they return it themselves and
// record it here.
import { ORDER_COMMENT_MAX_LENGTH, REFUND_REASONS } from '@sb/contracts';
import { isCurrencyCode } from '@sb/core';
import { groupedAmountInputOf, parseAmountInput } from '@sb/i18n';
import { Banner, CheckboxField, Form, SelectField, TextareaField } from '@sb/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { type JSX, useEffect, useId, useRef } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import type { AdminApi, MeStore, Order } from '../api.ts';
import { applyFieldIssues, messageKeyOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { useDebounced } from '../lists/use-debounced.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { useCurrencyUnit, useStoreFormatters } from '../stores/use-store-formatters.ts';
import { moneyText } from './order-text.ts';
import { UnitsFields } from './units-fields.tsx';
import { chosenUnits, refundableOf, type UnitValues } from './units.ts';
import { useOrderAction, useRequestKey } from './use-order-action.ts';
import type { Ids } from './use-order-changed.ts';
import { AmountField } from '../components/amount-field.tsx';

type CalculateBody = Parameters<AdminApi['calculateOrderRefund']>[0]['body'];
type RefundBody = Parameters<AdminApi['refundOrder']>[0]['body'];

interface RefundValues {
  readonly units: UnitValues;
  readonly shipping: string;
  /** Empty: what the API suggests. */
  readonly amount: string;
  /** Empty: whoever can. */
  readonly method: '' | RefundBody['method'];
  readonly restock: boolean;
  readonly reason: RefundBody['reason'];
  readonly note: string;
}

const NOTHING: CalculateBody = { lines: [], shippingAmount: { amount: 0 } };

const FIELDS = ['amount', 'method', 'reason', 'note'] as const;

export function RefundDialog({
  api,
  ids,
  store,
  order,
  everything,
  onClose,
}: {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  readonly order: Order;
  /** Starts with all that is left, as after cancelling. */
  readonly everything: boolean;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.orders.refund');
  const locale = useLocale();
  const formatters = useStoreFormatters();
  const formId = useId();
  const describeError = useDescribeError('admin.orders.refund.errors');
  const describeFailure = useDescribeFailure();
  const keyOf = useRequestKey(ids);
  const { currency } = order.total;
  const unit = useCurrencyUnit(currency);
  const amountOf = (text: string): number | null =>
    isCurrencyCode(currency) ? parseAmountInput(text, currency, locale) : null;
  const inputOf = (amount: number): string =>
    isCurrencyCode(currency) ? groupedAmountInputOf(amount, currency, locale) : '';

  const lines = order.lines.filter((line) => refundableOf(line) > 0);
  const form = useForm<RefundValues>({
    defaultValues: {
      units: Object.fromEntries(
        lines.map((line) => [line.id, everything ? String(refundableOf(line)) : '0']),
      ),
      shipping: '',
      amount: '',
      method: '',
      restock: true,
      reason: everything ? 'customer' : 'returned',
      note: '',
    },
  });
  const [units, shipping, method, typedAmount] = useWatch({
    control: form.control,
    name: ['units', 'shipping', 'method', 'amount'],
  });
  const calculated = (body: CalculateBody) => ({
    queryKey: ['stores', store.id, 'orders', order.id, 'refund', order.version, body] as const,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      api.calculateOrderRefund(
        { params: { storeId: store.id, orderId: order.id }, body },
        { signal },
      ),
  });
  // What is left is the same whatever is chosen.
  const limits = useQuery(calculated(NOTHING));
  const shippingLeft = limits.data?.maximumShipping.amount ?? 0;
  const shippingGivenRef = useRef(false);
  useEffect(() => {
    if (!everything || shippingLeft === 0 || shippingGivenRef.current) return;
    shippingGivenRef.current = true;
    if (isCurrencyCode(currency)) {
      form.setValue('shipping', groupedAmountInputOf(shippingLeft, currency, locale));
    }
  }, [everything, shippingLeft, currency, locale, form]);
  const chosen = chosenUnits(lines, units, refundableOf);
  const shippingAmount = shipping.trim() === '' ? 0 : amountOf(shipping);
  const isShippingLeft =
    shippingAmount !== null &&
    (limits.data === undefined || shippingAmount <= limits.data.maximumShipping.amount);
  // As text, so that it stays the same while the choice does.
  const choice =
    chosen.ok && isShippingLeft
      ? JSON.stringify({ lines: chosen.lines, shippingAmount: { amount: shippingAmount } })
      : null;
  const selection = useDebounced(choice);
  const preview = useQuery({
    // Verified boundary: written above, from the form's own values.
    ...calculated(selection === null ? NOTHING : (JSON.parse(selection) as CalculateBody)),
    placeholderData: keepPreviousData,
  });
  const { data } = preview;
  const amount = typedAmount.trim() === '' ? (data?.suggested.amount ?? 0) : amountOf(typedAmount);
  const whole = amount === data?.maximum.amount;
  const canProvider =
    data?.provider.refunds === 'any' || (data?.provider.refunds === 'whole' && whole);
  const by = method === '' ? (canProvider ? 'provider' : 'manual') : method;

  const refund = useOrderAction({
    api,
    storeId: store.id,
    orderId: order.id,
    run: (body: RefundBody) =>
      api.refundOrder({
        params: { storeId: store.id, orderId: order.id },
        body,
        idempotencyKey: keyOf(body),
      }),
    done: () => t(by === 'provider' ? 'asked' : 'recorded'),
    onRefused: (error) => {
      const rest = applyFieldIssues(error, form.setError, FIELDS);
      if (rest.some(({ path }) => path === 'shippingAmount')) {
        form.setError('shipping', { type: 'above_maximum' }, { shouldFocus: true });
        return true;
      }
      return rest.length === 0 && Object.keys(form.formState.errors).length > 0;
    },
    onClose,
  });
  // The amount is sent as it is shown: not before what is chosen has been calculated. A choice that
  // cannot be calculated is sent back to its field.
  const isReady =
    choice === null || (choice === selection && data !== undefined && !preview.isPlaceholderData);
  const submit = form.handleSubmit((values) => {
    if (!chosen.ok) {
      for (const lineId of chosen.wrong) form.setError(`units.${lineId}`, { type: 'units_left' });
      return;
    }
    if (shippingAmount === null) {
      form.setError('shipping', { type: 'invalid_amount' }, { shouldFocus: true });
      return;
    }
    if (!isShippingLeft) {
      form.setError('shipping', { type: 'above_maximum' }, { shouldFocus: true });
      return;
    }
    if (amount === null || amount === 0) {
      form.setError('amount', { type: amount === null ? 'invalid_amount' : 'below_minimum' });
      return;
    }
    refund.mutate({
      lines: chosen.lines.map((line) => ({ ...line, restock: values.restock })),
      shippingAmount: { amount: shippingAmount },
      amount: { amount },
      method: by,
      reason: values.reason,
      note: values.note,
    });
  });

  const text = (value: { readonly amount: number }) =>
    moneyText(formatters, { amount: value.amount, currency });
  // Of a cancelled order only what had been sent can still come back.
  const canRestock =
    chosen.ok &&
    chosen.lines.length > 0 &&
    (order.status !== 'cancelled' || order.fulfillments.length > 0);
  return (
    <FormDialog
      title={t('title', { name: order.name })}
      description={
        data === undefined ? t('description') : t('available', { amount: text(data.maximum) })
      }
      error={
        form.formState.errors.root?.message ??
        (preview.isError ? describeFailure(preview.error) : undefined)
      }
      formId={formId}
      saving={refund.isPending}
      isReady={isReady}
      saveLabel={
        amount === null || amount === 0
          ? t('submit')
          : t('submitAmount', { amount: text({ amount }) })
      }
      cancelLabel={t('back')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={refund.isPending} className="contents">
          {lines.length === 0 ? null : (
            <UnitsFields legend={t('items')} lines={lines} maxOf={refundableOf} />
          )}
          {canRestock ? (
            <CheckboxField name="restock" label={t('restock')} description={t('restockHelp')} />
          ) : null}
          {order.shipping === null ||
          data === undefined ||
          data.maximumShipping.amount === 0 ? null : (
            <AmountField
              name="shipping"
              label={t('shipping', { currency: unit })}
              description={t('shippingHelp', { amount: text(data.maximumShipping) })}
            />
          )}
          <AmountField
            name="amount"
            label={t('amount', { currency: unit })}
            placeholder={data === undefined ? '' : inputOf(data.suggested.amount)}
            description={
              data === undefined
                ? t('calculating')
                : t('amountHelp', { suggested: text(data.suggested), maximum: text(data.maximum) })
            }
          />
          {data === undefined ? null : data.provider.refunds === 'none' ? (
            <Banner
              title={t('byHandTitle')}
              description={t(`cannot.${messageKeyOf(data.provider.reason ?? 'manual_payment')}`)}
            />
          ) : (
            <>
              <SelectField
                name="method"
                label={t('method')}
                placeholder={t(`methods.${by}`)}
                options={(['provider', 'manual'] as const).map((value) => ({
                  value,
                  label: t(`methods.${value}`),
                }))}
                {...(data.provider.refunds === 'whole' ? { description: t('wholeOnly') } : {})}
              />
              {by === 'manual' ? <Banner title={t('byHandTitle')} /> : null}
            </>
          )}
          <SelectField
            name="reason"
            label={t('reason')}
            options={REFUND_REASONS.map((value) => ({
              value,
              label: t(`reasons.${messageKeyOf(value)}`),
            }))}
          />
          <TextareaField
            name="note"
            label={t('note')}
            description={t('noteHelp')}
            rows={2}
            maxLength={ORDER_COMMENT_MAX_LENGTH}
          />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
