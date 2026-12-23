// Sending an order, or a part of it, with its tracking (FUL-002; P4.9.4), and changing the tracking
// of what was sent.
import {
  TRACKING_TEXT_MAX_LENGTH,
  TRACKING_URL_MAX_LENGTH,
  updateFulfillment,
} from '@sb/contracts';
import { Form, TextField } from '@sb/ui';
import { type JSX, useId } from 'react';
import { useForm, type UseFormSetError } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore, Order } from '../api.ts';
import { applyFieldIssues, useDescribeError } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { UnitsFields } from './units-fields.tsx';
import { chosenUnits, type UnitValues } from './units.ts';
import { useOrderAction, useRequestKey } from './use-order-action.ts';
import type { Ids } from './use-order-changed.ts';

type Fulfillment = Order['fulfillments'][number];

interface TrackingValues {
  readonly trackingCompany: string;
  readonly trackingNumber: string;
  readonly trackingUrl: string;
}

const TRACKING_FIELDS = ['trackingCompany', 'trackingNumber', 'trackingUrl'] as const;

/** Whether the tracking can be sent; puts what is wrong on its field. */
function checksOut<T extends TrackingValues>(
  { trackingCompany, trackingNumber, trackingUrl }: TrackingValues,
  setError: UseFormSetError<T>,
): boolean {
  const checked = updateFulfillment.body.safeParse({
    trackingCompany,
    trackingNumber,
    trackingUrl: trackingUrl.trim(),
  });
  if (checked.success) return true;
  // The inputs keep the texts within their lengths: only the address can be wrong.
  setError('trackingUrl' as Parameters<typeof setError>[0], { type: 'invalid_url' });
  return false;
}

function TrackingFields(): JSX.Element {
  const t = useTranslations('admin.orders.fulfill');
  return (
    <>
      <TextField name="trackingCompany" label={t('company')} maxLength={TRACKING_TEXT_MAX_LENGTH} />
      <TextField
        name="trackingNumber"
        label={t('number')}
        maxLength={TRACKING_TEXT_MAX_LENGTH}
        dir="ltr"
      />
      <TextField
        name="trackingUrl"
        label={t('url')}
        description={t('urlHelp')}
        inputMode="url"
        maxLength={TRACKING_URL_MAX_LENGTH}
        dir="ltr"
      />
    </>
  );
}

const fulfillableOf = (line: Order['lines'][number]): number => line.fulfillableQuantity;

export function FulfillDialog({
  api,
  ids,
  store,
  order,
  onClose,
}: {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  readonly order: Order;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.orders.fulfill');
  const formId = useId();
  const describeError = useDescribeError('admin.orders.fulfill.errors');
  const keyOf = useRequestKey(ids);
  const lines = order.lines.filter((line) => fulfillableOf(line) > 0);
  const form = useForm<TrackingValues & { units: UnitValues }>({
    defaultValues: {
      units: Object.fromEntries(lines.map((line) => [line.id, String(fulfillableOf(line))])),
      trackingCompany: '',
      trackingNumber: '',
      trackingUrl: '',
    },
  });
  const send = useOrderAction({
    api,
    storeId: store.id,
    orderId: order.id,
    run: (body: Parameters<AdminApi['fulfillOrder']>[0]['body']) =>
      api.fulfillOrder({
        params: { storeId: store.id, orderId: order.id },
        body,
        idempotencyKey: keyOf(body),
      }),
    done: () => t('done'),
    onRefused: (error) =>
      applyFieldIssues(error, form.setError, TRACKING_FIELDS).length === 0 &&
      Object.keys(form.formState.errors).length > 0,
    onClose,
  });
  const submit = form.handleSubmit(({ units, ...tracking }) => {
    const chosen = chosenUnits(lines, units, fulfillableOf);
    if (!chosen.ok) {
      for (const lineId of chosen.wrong) form.setError(`units.${lineId}`, { type: 'units_left' });
      return;
    }
    if (chosen.lines.length === 0) {
      form.setError('root', { message: t('nothing') });
      return;
    }
    if (checksOut(tracking, form.setError)) send.mutate({ ...tracking, lines: chosen.lines });
  });
  return (
    <FormDialog
      title={t('title', { name: order.name })}
      description={t('description')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={send.isPending}
      saveLabel={t('submit')}
      cancelLabel={t('back')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={send.isPending} className="contents">
          <UnitsFields legend={t('items')} lines={lines} maxOf={fulfillableOf} />
          <TrackingFields />
        </fieldset>
      </Form>
    </FormDialog>
  );
}

export function TrackingDialog({
  api,
  store,
  order,
  fulfillment,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly order: Order;
  readonly fulfillment: Fulfillment;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.orders.fulfill');
  const formId = useId();
  const describeError = useDescribeError('admin.orders.fulfill.errors');
  const { trackingCompany, trackingNumber, trackingUrl } = fulfillment;
  const form = useForm<TrackingValues>({
    defaultValues: { trackingCompany, trackingNumber, trackingUrl },
  });
  const save = useOrderAction({
    api,
    storeId: store.id,
    orderId: order.id,
    run: (body: TrackingValues) =>
      api.updateFulfillment({
        params: { storeId: store.id, orderId: order.id, fulfillmentId: fulfillment.id },
        body,
      }),
    done: () => t('tracked'),
    onRefused: (error) =>
      applyFieldIssues(error, form.setError, TRACKING_FIELDS).length === 0 &&
      Object.keys(form.formState.errors).length > 0,
    onClose,
  });
  const submit = form.handleSubmit((values) => {
    if (checksOut(values, form.setError)) save.mutate(values);
  });
  return (
    <FormDialog
      title={t('trackTitle')}
      description={t('trackDescription')}
      error={undefined}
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
          <TrackingFields />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
