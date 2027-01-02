// The page of a draft order (UX §4 "Orders"; ORD-008; P6.7.3): what staff put together for a
// customer, at prices of their own where they say so. Once it is saved, its link can be emailed or
// copied, and what is paid elsewhere can be made an order at once.
import { omit } from '@sb/core';
import { ApiError } from '@sb/api-client';
import { CART_LINES_MAX, CART_NOTE_MAX_LENGTH, DRAFT_TITLE_MAX_LENGTH } from '@sb/contracts';
import { addressLines } from '@sb/core/addresses';
import { countryOptions } from '@sb/i18n';
import {
  Badge,
  Banner,
  Button,
  CheckboxField,
  Form,
  Input,
  Label,
  Page,
  PageHeader,
  SaveBar,
  SelectField,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import {
  type FieldPath,
  useFieldArray,
  useForm,
  useFormContext,
  useFormState,
  useWatch,
} from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import { type AdminApi, type DraftOrder, draftOrderQuery, type MeStore } from '../../api.ts';
import { Section } from '../../catalog/section.tsx';
import { RecordPicker } from '../../components/record-picker.tsx';
import { UnsavedChanges } from '../../components/unsaved-changes.tsx';
import { customerName } from '../../customers/customer-form.ts';
import {
  problemCodeOf,
  problemMeta,
  statusOf,
  useDescribeError,
  useDescribeFailure,
} from '../../errors.ts';
import { can } from '../../shell/navigation.ts';
import {
  useCurrencyUnit,
  useStoreDetails,
  useStoreFormatters,
} from '../../stores/use-store-formatters.ts';
import { moneyText } from '../order-text.ts';
import type { Ids } from '../use-order-changed.ts';
import { DraftActions } from './draft-actions.tsx';
import { DraftAddressDialog } from './draft-address-dialog.tsx';
import {
  draftBody,
  type DraftBody,
  draftFieldOf,
  type DraftValues,
  draftValues,
  type MoneyConventions,
} from './draft-form.ts';
import { DRAFT_TONES } from './draft-text.ts';
import { VariantPicker } from './variant-picker.tsx';
import { AmountField } from '../../components/amount-field.tsx';

const FORM_ID = 'draft-order-editor';

export function DraftEditor({
  api,
  ids,
  store,
  draft,
  conventions,
}: {
  readonly api: AdminApi;
  readonly ids: Ids;
  readonly store: MeStore;
  /** `null` for a new draft. */
  readonly draft: DraftOrder | null;
  readonly conventions: MoneyConventions;
}): JSX.Element {
  const t = useTranslations('admin.draftOrders.editor');
  const tDrafts = useTranslations('admin.draftOrders');
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.draftOrders.editor.errors');
  const describeFailure = useDescribeFailure();
  const [version, setVersion] = useState(draft?.version ?? 0);
  const form = useForm<DraftValues>({ defaultValues: draftValues(draft, conventions) });
  const { isDirty } = form.formState;
  const editable = can(store, 'orders:write') && draft?.status !== 'completed';
  const listChanged = () =>
    queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'draft-orders', 'list'] });
  /** What an action answered is the draft as it is now. */
  const changed = async (saved: DraftOrder) => {
    queryClient.setQueryData(draftOrderQuery(api, store.id, saved.id).queryKey, saved);
    setVersion(saved.version);
    form.reset(draftValues(saved, conventions));
    await listChanged();
  };
  const say = (issues: readonly { readonly path: string; readonly code: string }[]) => {
    issues.forEach(({ path, code }, index) => {
      // Verified boundary: `draftFieldOf` names the form's own fields.
      form.setError(path as FieldPath<DraftValues>, { type: code }, { shouldFocus: index === 0 });
    });
  };
  const save = useMutation({
    mutationFn: (body: DraftBody) =>
      draft === null
        ? api.createDraftOrder({ params: { storeId: store.id }, body })
        : api.replaceDraftOrder({
            params: { storeId: store.id, draftOrderId: draft.id },
            body,
            expectedVersion: version,
          }),
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      await changed(saved);
      toast({ title: t('saved'), tone: 'success' });
      if (draft === null) {
        await navigate({
          to: '/stores/$storeId/orders/drafts/$draftOrderId',
          params: { storeId: store.id, draftOrderId: saved.id },
          ignoreBlocker: true,
        });
      }
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const { current } = error;
        if (typeof current === 'object' && current !== null && 'version' in current) {
          setVersion(Number(current.version));
        }
        toast({ title: t('conflictTitle'), description: t('conflictDescription') });
        return;
      }
      if (error instanceof ApiError && statusOf(error) === 422) {
        const issues = error.problem?.errors ?? [];
        say(issues.map(({ path, code }) => ({ path: draftFieldOf(path), code })));
        if (issues.length > 0) return;
      }
      toast({
        title: t('saveFailed'),
        description:
          problemMeta(error, 'reason') === 'being_paid'
            ? tDrafts('beingPaid')
            : describeFailure(error),
        tone: 'danger',
      });
    },
  });
  const submit = form.handleSubmit((values) => {
    const request = draftBody(values, conventions);
    if (request.ok) save.mutate(request.body);
    else say(request.issues);
  });
  return (
    <Page width="editor">
      <UnsavedChanges when={isDirty && !save.isPending} />
      <PageHeader
        title={draft === null ? t('newTitle') : t('title', { name: draft.name })}
        back={
          <Link
            to="/stores/$storeId/orders/drafts"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {tDrafts('title')}
          </Link>
        }
        actions={
          draft === null || !editable ? undefined : (
            <DraftActions
              api={api}
              ids={ids}
              store={store}
              draft={draft}
              isDirty={isDirty}
              onChanged={changed}
              onDeleted={listChanged}
            />
          )
        }
      />
      {draft === null ? null : <DraftState store={store} draft={draft} />}
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        onSubmit={(event) => {
          // An error of the whole list is of no field, so nothing else takes it away.
          form.clearErrors();
          void submit(event);
        }}
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="flex min-w-0 flex-col gap-6">
              <Items api={api} store={store} conventions={conventions} draft={draft} />
              <Shipping conventions={conventions} />
              {draft === null ? null : <Totals draft={draft} isDirty={isDirty} />}
            </div>
            <div className="flex min-w-0 flex-col gap-6">
              <CustomerSection api={api} store={store} editable={editable} />
              <Section title={t('note')}>
                <TextareaField
                  name="note"
                  rows={3}
                  label={t('fields.note')}
                  description={t('noteHelp')}
                  maxLength={CART_NOTE_MAX_LENGTH}
                />
              </Section>
            </div>
          </div>
        </fieldset>
      </Form>
      {editable ? (
        <SaveBar
          visible={isDirty || draft === null}
          message={t(draft === null ? 'unsavedNew' : 'unsaved')}
          discardLabel={t('discard')}
          saveLabel={t('save')}
          onDiscard={() => {
            form.reset();
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </Page>
  );
}

/** Where the draft stands: its link while it can be paid, its order once it is one. */
function DraftState({
  store,
  draft,
}: {
  readonly store: MeStore;
  readonly draft: DraftOrder;
}): JSX.Element {
  const t = useTranslations('admin.draftOrders');
  const formatters = useStoreFormatters();
  const toast = useToast();
  const id = useId();
  const { openedAt, order, paymentUrl, sentAt, status } = draft;
  const time = (at: string) => formatters.dateTime(new Date(at));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Badge tone={DRAFT_TONES[status]}>{t(`statuses.${status}`)}</Badge>
        {sentAt === null ? null : <span>{t('sentAt', { date: time(sentAt) })}</span>}
        {openedAt === null ? null : <span>{t('openedAt', { date: time(openedAt) })}</span>}
      </div>
      {order === null ? null : (
        <Banner
          title={t('completedTitle', { name: order.name })}
          action={
            <Link
              to="/stores/$storeId/orders/$orderId"
              params={{ storeId: store.id, orderId: order.id }}
              className="text-link-inline"
            >
              {t('viewOrder')}
            </Link>
          }
        />
      )}
      {paymentUrl === null ? null : (
        <div className="flex max-w-2xl flex-col gap-1">
          <Label htmlFor={id}>{t('link')}</Label>
          <div className="flex gap-2">
            <Input
              id={id}
              readOnly
              dir="ltr"
              value={paymentUrl}
              onFocus={(event) => {
                event.target.select();
              }}
            />
            <Button
              variant="secondary"
              onClick={() => {
                void navigator.clipboard.writeText(paymentUrl).then(() => {
                  toast({ title: t('linkCopied'), tone: 'success' });
                });
              }}
            >
              {t('copyLink')}
            </Button>
          </div>
          <p className="text-sm text-fg-muted">{t('linkHelp')}</p>
        </div>
      )}
    </div>
  );
}

function Items({
  api,
  store,
  conventions,
  draft,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly conventions: MoneyConventions;
  readonly draft: DraftOrder | null;
}): JSX.Element {
  const t = useTranslations('admin.draftOrders.editor');
  const { control, getValues, setValue } = useFormContext<DraftValues>();
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const { errors } = useFormState({ control, name: 'lines' });
  const [picking, setPicking] = useState(false);
  const describeError = useDescribeError('admin.draftOrders.editor.errors');
  const problem = errors.lines?.type;
  const isFull = fields.length >= CART_LINES_MAX;
  const short = new Set(
    draft?.lines.filter(({ isAvailable }) => !isAvailable).map(({ variantId }) => variantId),
  );
  return (
    <Section
      title={t('items')}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={isFull}
            onClick={() => {
              setPicking(true);
            }}
          >
            {t('addProduct')}
          </Button>
          <Button
            variant="secondary"
            disabled={isFull}
            onClick={() => {
              append({
                variantId: null,
                title: '',
                detail: '',
                quantity: '1',
                price: '',
                taxable: true,
                requiresShipping: true,
              });
            }}
          >
            {t('addOwn')}
          </Button>
        </div>
      }
    >
      {typeof problem === 'string' ? (
        <p role="alert" className="text-sm text-danger">
          {describeError('lines', { type: problem })}
        </p>
      ) : null}
      {fields.length === 0 ? <p className="text-sm text-fg-muted">{t('noItems')}</p> : null}
      <ul className="flex flex-col divide-y divide-border">
        {fields.map((field, index) => (
          <Line
            key={field.id}
            index={index}
            conventions={conventions}
            isShort={field.variantId !== null && short.has(field.variantId)}
            onRemove={() => {
              remove(index);
            }}
          />
        ))}
      </ul>
      <VariantPicker
        api={api}
        storeId={store.id}
        open={picking}
        onOpenChange={setPicking}
        onConfirm={(variants) => {
          for (const { variantId, title, variantTitle, sku, requiresShipping } of variants) {
            const lines = getValues('lines');
            const at = lines.findIndex((line) => line.variantId === variantId);
            const there = lines[at];
            // Chosen again: one more of it.
            if (there !== undefined) {
              setValue(`lines.${at}.quantity`, String((Number(there.quantity) || 0) + 1), {
                shouldDirty: true,
              });
              continue;
            }
            append({
              variantId,
              title,
              detail: [variantTitle, sku ?? ''].filter((part) => part !== '').join(' · '),
              quantity: '1',
              price: '',
              taxable: true,
              requiresShipping,
            });
          }
        }}
      />
    </Section>
  );
}

function Line({
  index,
  conventions: { currency },
  isShort,
  onRemove,
}: {
  readonly index: number;
  readonly conventions: MoneyConventions;
  /** Whether there was too little of it when the draft was read. */
  readonly isShort: boolean;
  readonly onRemove: () => void;
}): JSX.Element {
  const t = useTranslations('admin.draftOrders.editor');
  const unit = useCurrencyUnit(currency);
  const line = useWatch<DraftValues, `lines.${number}`>({ name: `lines.${index}` });
  const isOwn = line.variantId === null;
  const name = line.title === '' ? t('ownItem') : line.title;
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        {isOwn ? (
          <TextField
            name={`lines.${index}.title`}
            label={t('fields.title')}
            maxLength={DRAFT_TITLE_MAX_LENGTH}
            fieldClassName="flex-1"
          />
        ) : (
          <div className="flex min-w-0 flex-col gap-0.5 text-sm">
            <span className="font-medium break-words">{line.title}</span>
            {line.detail === '' ? null : <span className="text-fg-muted">{line.detail}</span>}
            {isShort ? <span className="text-warning">{t('tooFew')}</span> : null}
          </div>
        )}
        <Button variant="danger-ghost" aria-label={t('removeNamed', { name })} onClick={onRemove}>
          {t('remove')}
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name={`lines.${index}.quantity`}
          label={t('fields.quantity')}
          inputMode="numeric"
          autoComplete="off"
        />
        <AmountField
          name={`lines.${index}.price`}
          label={t('fields.price', { currency: unit })}
          {...(isOwn ? {} : { description: t('priceHelp') })}
        />
      </div>
      {isOwn ? (
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <CheckboxField name={`lines.${index}.requiresShipping`} label={t('fields.ships')} />
          <CheckboxField name={`lines.${index}.taxable`} label={t('fields.taxable')} />
        </div>
      ) : null}
    </li>
  );
}

function Shipping({
  conventions: { currency },
}: {
  readonly conventions: MoneyConventions;
}): JSX.Element {
  const t = useTranslations('admin.draftOrders.editor');
  const unit = useCurrencyUnit(currency);
  const shipping = useWatch<DraftValues, 'shipping'>({ name: 'shipping' });
  return (
    <Section title={t('shipping')}>
      <SelectField
        name="shipping"
        label={t('fields.shipping')}
        options={(['rates', 'agreed'] as const).map((value) => ({
          value,
          label: t(`shippings.${value}`),
        }))}
      />
      {shipping === 'agreed' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            name="shippingName"
            label={t('fields.shippingName')}
            maxLength={DRAFT_TITLE_MAX_LENGTH}
          />
          <AmountField name="shippingPrice" label={t('fields.shippingPrice', { currency: unit })} />
        </div>
      ) : null}
    </Section>
  );
}

/** What it comes to as the API computed it, of the draft as it was saved. */
function Totals({
  draft,
  isDirty,
}: {
  readonly draft: DraftOrder;
  readonly isDirty: boolean;
}): JSX.Element {
  const t = useTranslations('admin.draftOrders.editor');
  const formatters = useStoreFormatters();
  const { totals } = draft;
  const rows = [
    ['subtotal', totals.subtotal],
    ...(totals.discountTotal.amount === 0 ? [] : [['discount', totals.discountTotal] as const]),
    ...(totals.shippingTotal === null ? [] : [['shippingTotal', totals.shippingTotal] as const]),
    ...(totals.taxTotal.amount === 0
      ? []
      : [[totals.taxesIncluded ? 'taxIncluded' : 'tax', totals.taxTotal] as const]),
    ['total', totals.total],
  ] as const;
  return (
    <Section title={t('totals')}>
      {isDirty ? <p className="text-sm text-fg-muted">{t('totalsLater')}</p> : null}
      <dl className="flex flex-col gap-2 text-sm">
        {rows.map(([key, amount]) => (
          <div
            key={key}
            className={
              key === 'total'
                ? 'flex justify-between gap-4 font-semibold'
                : 'flex justify-between gap-4'
            }
          >
            <dt>{t(`amounts.${key}`)}</dt>
            <dd>{moneyText(formatters, amount)}</dd>
          </div>
        ))}
      </dl>
      {totals.shippingTotal === null ? (
        <p className="text-sm text-fg-muted">{t('shippingLater')}</p>
      ) : null}
    </Section>
  );
}

function CustomerSection({
  api,
  store,
  editable,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.draftOrders.editor');
  const toast = useToast();
  const locale = useLocale();
  const describeFailure = useDescribeFailure();
  const storeCountry = useStoreDetails().data?.countryCode ?? '';
  const { control, setValue } = useFormContext<DraftValues>();
  const address = useWatch({ control, name: 'shippingAddress' });
  const customerId = useWatch({ control, name: 'customerId' });
  const [open, setOpen] = useState<'customer' | 'address' | null>(null);
  const change = { shouldDirty: true, shouldValidate: false };
  const choose = async (id: string) => {
    try {
      const customer = await api.getCustomer({
        params: { storeId: store.id, customerId: id },
      });
      setValue('customerId', id, change);
      setValue('email', customer.email, change);
      setValue('phone', customer.phone, change);
      const home = customer.addresses.find(({ isDefault }) => isDefault) ?? customer.addresses[0];
      if (home !== undefined) {
        setValue('shippingAddress', omit(home, ['id', 'isDefault', 'phone']), change);
      }
    } catch (error) {
      toast({ title: t('customerFailed'), description: describeFailure(error), tone: 'danger' });
    }
  };
  const country = countryOptions(locale).find(({ value }) => value === address?.countryCode)?.label;
  return (
    <Section
      title={t('customer')}
      actions={
        editable && can(store, 'customers:read') ? (
          <Button
            variant="secondary"
            onClick={() => {
              setOpen('customer');
            }}
          >
            {t('chooseCustomer')}
          </Button>
        ) : null
      }
    >
      {customerId === null ? null : (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          {t('knownCustomer')}
          {editable ? (
            <Button
              variant="ghost"
              onClick={() => {
                setValue('customerId', null, change);
              }}
            >
              {t('forgetCustomer')}
            </Button>
          ) : null}
        </p>
      )}
      <TextField
        name="email"
        type="email"
        label={t('fields.email')}
        description={t('emailHelp')}
        autoComplete="off"
      />
      <TextField name="phone" type="tel" label={t('fields.phone')} autoComplete="off" />
      <div className="flex flex-col items-start gap-2">
        <h3 className="text-sm font-medium">{t('address')}</h3>
        {address === null ? (
          <p className="text-sm text-fg-muted">{t('noAddress')}</p>
        ) : (
          <address className="text-sm break-words whitespace-pre-line not-italic">
            {[
              ...addressLines(
                { ...address, name: `${address.firstName} ${address.lastName}`.trim() },
                locale,
              ),
              country ?? address.countryCode,
            ].join('\n')}
          </address>
        )}
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setOpen('address');
              }}
            >
              {t(address === null ? 'addAddress' : 'editAddress')}
            </Button>
            {address === null ? null : (
              <Button
                variant="danger-ghost"
                onClick={() => {
                  setValue('shippingAddress', null, change);
                }}
              >
                {t('removeAddress')}
              </Button>
            )}
          </div>
        ) : null}
      </div>
      <RecordPicker
        queryKey={['stores', store.id, 'customers', 'picker']}
        load={async (query, signal) => {
          const answer = await api.listCustomers(
            { params: { storeId: store.id }, query },
            { signal },
          );
          return {
            data: answer.data.map((customer) => ({
              id: customer.id,
              title: customerName(customer),
              description: customer.email,
            })),
            page: answer.page,
          };
        }}
        open={open === 'customer'}
        onOpenChange={(isOpen) => {
          setOpen(isOpen ? 'customer' : null);
        }}
        title={t('chooseCustomer')}
        chosen={new Set(customerId === null ? [] : [customerId])}
        multiple={false}
        onConfirm={([first]) => {
          setOpen(null);
          if (first !== undefined) void choose(first.id);
        }}
      />
      {open === 'address' ? (
        <DraftAddressDialog
          address={address}
          storeCountry={storeCountry}
          onDone={(next) => {
            setValue('shippingAddress', next, change);
            setOpen(null);
          }}
          onClose={() => {
            setOpen(null);
          }}
        />
      ) : null}
    </Section>
  );
}
