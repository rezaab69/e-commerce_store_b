// The same change to many products (P8.7.5): those chosen in the list, or all its view finds. It
// runs in the background as a job, and the job list says how it went.
import { PRODUCT_STATUSES, PRODUCT_TAGS_MAX, PRODUCT_TEXT_MAX_LENGTH } from '@sb/contracts';
import { parseAmountInput } from '@sb/i18n';
import { CheckboxField, Form, SelectField, TextField, useToast } from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouteContext } from '@tanstack/react-router';
import { type JSX, useId } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore } from '../api.ts';
import { messageKeyOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { useRequestKey } from '../orders/use-order-action.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { useCurrencyUnit, useMoneyConventions } from '../stores/use-store-formatters.ts';
import { AmountField, DecimalField } from '../components/amount-field.tsx';

type CreateBody = Parameters<AdminApi['createBulkJob']>[0]['body'];
type EditBody = Extract<CreateBody, { kind: 'product_edit' }>;
type Changes = EditBody['changes'];

const PRICES = ['raise_percent', 'lower_percent', 'raise_amount', 'lower_amount', 'set'] as const;
const COMPARE = ['previous_price', 'clear'] as const;

export interface EditValues {
  readonly status: '' | (typeof PRODUCT_STATUSES)[number];
  readonly vendor: string;
  readonly clearVendor: boolean;
  readonly productType: string;
  readonly clearProductType: boolean;
  readonly addTags: string;
  readonly removeTags: string;
  readonly price: '' | (typeof PRICES)[number];
  readonly priceValue: string;
  readonly compareAtPrice: '' | (typeof COMPARE)[number];
}

const NOTHING: EditValues = {
  status: '',
  vendor: '',
  clearVendor: false,
  productType: '',
  clearProductType: false,
  addTags: '',
  removeTags: '',
  price: '',
  priceValue: '',
  compareAtPrice: '',
};

interface Refusal {
  readonly field: keyof EditValues;
  readonly type: string;
}

function tagsOf(text: string): string[] {
  return text
    .split(/[,،]/u)
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '');
}

/** Hundredths of a percent, as typed with at most two decimals; `null` when it is no percentage. */
function bpsOf(text: string, amountOf: (text: string) => number | null): number | null {
  const bps = amountOf(text);
  return bps === null || bps === 0 ? null : bps;
}

/** What the form asks for, or the field that keeps it from being asked. */
export function changesOf(
  values: EditValues,
  amounts: {
    readonly price: (text: string) => number | null;
    readonly percent: (text: string) => number | null;
  },
): Changes | Refusal {
  const { status, price, compareAtPrice } = values;
  const vendor = values.clearVendor ? null : values.vendor.trim();
  const productType = values.clearProductType ? null : values.productType.trim();
  const addTags = tagsOf(values.addTags);
  const removeTags = tagsOf(values.removeTags);
  if (addTags.length > PRODUCT_TAGS_MAX) return { field: 'addTags', type: 'too_many' };
  let priceChange: Changes['price'];
  if (price === 'raise_percent' || price === 'lower_percent') {
    const bps = bpsOf(values.priceValue, amounts.percent);
    if (bps === null || (price === 'lower_percent' && bps > 10_000) || bps > 90_000) {
      return { field: 'priceValue', type: 'invalid_percent' };
    }
    priceChange = { kind: 'by_percentage', percentageBps: price === 'raise_percent' ? bps : -bps };
  } else if (price !== '') {
    const amount = amounts.price(values.priceValue);
    if (amount === null) return { field: 'priceValue', type: 'invalid_amount' };
    priceChange =
      price === 'set'
        ? { kind: 'set', price: { amount } }
        : // eslint-disable-next-line no-restricted-syntax -- which way the price goes, as typed
          { kind: 'by_amount', amount: price === 'raise_amount' ? amount : -amount };
  }
  if (compareAtPrice === 'previous_price' && priceChange === undefined) {
    return { field: 'compareAtPrice', type: 'needs_price' };
  }
  const changes: Changes = {
    ...(status === '' ? {} : { status }),
    ...(vendor === '' ? {} : { vendor }),
    ...(productType === '' ? {} : { productType }),
    ...(addTags.length === 0 ? {} : { addTags }),
    ...(removeTags.length === 0 ? {} : { removeTags }),
    ...(priceChange === undefined ? {} : { price: priceChange }),
    ...(compareAtPrice === '' ? {} : { compareAtPrice }),
  };
  return Object.keys(changes).length === 0 ? { field: 'status', type: 'nothing' } : changes;
}

export function EditProductsDialog({
  store,
  products,
  count,
  onClose,
}: {
  readonly store: MeStore;
  readonly products: EditBody['products'];
  /** How many were chosen; `null` for all that the list finds. */
  readonly count: number | null;
  readonly onClose: () => void;
}): JSX.Element | null {
  const t = useTranslations('admin.bulk.editDialog');
  const tStatuses = useTranslations('admin.products.statuses');
  const { api, ids } = useRouteContext({ from: '/_app/stores/$storeId' });
  const conventions = useMoneyConventions();
  const unit = useCurrencyUnit(conventions?.currency ?? '');
  const formId = useId();
  const keyOf = useRequestKey(ids);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeError = useDescribeError('admin.bulk.editDialog.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<EditValues>({ defaultValues: NOTHING });
  const [price, clearVendor, clearProductType] = useWatch({
    control: form.control,
    name: ['price', 'clearVendor', 'clearProductType'],
  });
  const start = useMutation({
    mutationFn: (body: EditBody) =>
      api.createBulkJob({ params: { storeId: store.id }, body, idempotencyKey: keyOf(body) }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'bulk-jobs'] });
      toast({ title: t('started'), description: t('startedDescription'), tone: 'success' });
      onClose();
      void navigate({ to: '/stores/$storeId/bulk-jobs', params: { storeId: store.id } });
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  if (conventions === null) return null;
  const { currency, locale } = conventions;
  const submit = form.handleSubmit((values) => {
    const changes = changesOf(values, {
      price: (text) => parseAmountInput(text, currency, locale),
      // A percentage is typed as an amount with two decimals is.
      percent: (text) => parseAmountInput(text, 'EUR', locale),
    });
    if ('field' in changes) {
      form.setError(changes.field, { type: changes.type }, { shouldFocus: true });
      return;
    }
    start.mutate({ kind: 'product_edit', products, changes });
  });
  const isPercent = price === 'raise_percent' || price === 'lower_percent';
  const PriceField = isPercent ? DecimalField : AmountField;
  return (
    <FormDialog
      title={t('title')}
      description={count === null ? t('ofView') : t('ofChosen', { count })}
      error={undefined}
      formId={formId}
      saving={start.isPending}
      saveLabel={t('submit')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={start.isPending} className="contents">
          <SelectField
            name="status"
            label={t('status')}
            placeholder={t('keep')}
            options={PRODUCT_STATUSES.map((value) => ({ value, label: tStatuses(value) }))}
          />
          <SelectField
            name="price"
            label={t('price')}
            placeholder={t('keep')}
            options={PRICES.map((value) => ({ value, label: t(`prices.${messageKeyOf(value)}`) }))}
          />
          {price === '' ? null : (
            <PriceField
              name="priceValue"
              label={isPercent ? t('percent') : t('amount', { currency: unit })}
            />
          )}
          <SelectField
            name="compareAtPrice"
            label={t('compareAtPrice')}
            placeholder={t('keep')}
            options={COMPARE.map((value) => ({
              value,
              label: t(`compare.${messageKeyOf(value)}`),
            }))}
          />
          <TextField name="addTags" label={t('addTags')} description={t('tagsHelp')} />
          <TextField name="removeTags" label={t('removeTags')} />
          {clearVendor ? null : (
            <TextField name="vendor" label={t('vendor')} maxLength={PRODUCT_TEXT_MAX_LENGTH} />
          )}
          <CheckboxField name="clearVendor" label={t('clearVendor')} />
          {clearProductType ? null : (
            <TextField
              name="productType"
              label={t('productType')}
              maxLength={PRODUCT_TEXT_MAX_LENGTH}
            />
          )}
          <CheckboxField name="clearProductType" label={t('clearProductType')} />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
