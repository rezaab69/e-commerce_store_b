// A discount's page (DSC-001 to DSC-005; P4.5.5, P6-WP2): its code or that it applies by itself, what it
// takes off and off what, whom it is for, its conditions, limits and dates, what it combines with, and
// how often it was used. A new discount has the same form.
import { ApiError } from '@sb/api-client';
import { Discount as DiscountSchema, DISCOUNT_CLASSES } from '@sb/contracts';
import {
  Badge,
  Banner,
  Button,
  CheckboxField,
  cn,
  ConfirmDialog,
  Form,
  PageHeader,
  SaveBar,
  SelectField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeftIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useController, useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import { type AdminApi, type Discount, discountQuery, type MeStore } from '../api.ts';
import { CollectionPicker } from '../catalog/collection-picker.tsx';
import { ProductPicker } from '../catalog/product-picker.tsx';
import { Section } from '../catalog/section.tsx';
import { type PickedRecord, RecordPicker } from '../components/record-picker.tsx';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { messageKeyOf, problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { customerName } from '../customers/customer-form.ts';
import { can } from '../shell/navigation.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import {
  COMBINES,
  discountBody,
  type DiscountConventions,
  discountFieldOf,
  type DiscountTargetItem,
  type DiscountValues,
  discountValues,
} from './discount-form.ts';
import { DISCOUNT_TONES, nameOf } from './discount-text.ts';
import { UniqueCodes } from './unique-codes.tsx';

const FORM_ID = 'discount-editor';
const METHODS = ['code', 'unique_codes', 'automatic'] as const;

/** One with unique codes stays that way, and no other becomes one. */
const methodsOf = (discount: Discount | null) =>
  METHODS.filter(
    (method) => discount === null || (method === 'unique_codes') === discount.uniqueCodes,
  );
const KINDS = ['percentage', 'fixed_amount', 'buy_x_get_y', 'free_shipping'] as const;
const AUDIENCES = ['everyone', 'segments', 'customers'] as const;
const SCOPES = ['order', 'products', 'collections'] as const;

/** The queries that show discounts: their lists, and the one that was saved. */
function useDiscountSaved(api: AdminApi, storeId: string): (saved: Discount) => Promise<void> {
  const queryClient = useQueryClient();
  return async (saved) => {
    queryClient.setQueryData(discountQuery(api, storeId, saved.id).queryKey, saved);
    await queryClient.invalidateQueries({ queryKey: ['stores', storeId, 'discounts', 'list'] });
  };
}

export function DiscountEditor({
  api,
  store,
  discount,
  conventions,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  /** `null` for a new discount. */
  readonly discount: Discount | null;
  readonly conventions: DiscountConventions;
}): JSX.Element {
  const t = useTranslations('admin.discounts.editor');
  const toast = useToast();
  const navigate = useNavigate();
  const describeError = useDescribeError('admin.discounts.editor.errors');
  const describeFailure = useDescribeFailure();
  const discountSaved = useDiscountSaved(api, store.id);
  const editable = can(store, 'discounts:write');
  // The version the form's values were read at; a conflict moves it to the current one.
  const [version, setVersion] = useState(discount?.version ?? 0);
  const [conflict, setConflict] = useState<Discount | null>(null);
  const form = useForm<DiscountValues>({ defaultValues: discountValues(discount, conventions) });
  const { isDirty } = form.formState;
  const kind = useWatch({ control: form.control, name: 'kind' });
  const [scope, getScope, method, audience] = useWatch({
    control: form.control,
    name: ['scope', 'getScope', 'method', 'audience'],
  });
  const isOffer = kind === 'buy_x_get_y';

  const save = useMutation({
    mutationFn: ({
      body,
      expectedVersion,
    }: {
      body: Extract<ReturnType<typeof discountBody>, { ok: true }>['body'];
      expectedVersion: number;
    }) => {
      const params = { storeId: store.id };
      return discount === null
        ? api.createDiscount({ params, body })
        : api.updateDiscount({
            params: { ...params, discountId: discount.id },
            body,
            expectedVersion,
          });
    },
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      setConflict(null);
      setVersion(saved.version);
      await discountSaved(saved);
      toast({ title: discount === null ? t('created') : t('saved'), tone: 'success' });
      form.reset(discountValues(saved, conventions));
      if (discount === null) {
        void navigate({
          // Leaving is what was asked for: the discount was saved.
          ignoreBlocker: true,
          to: '/stores/$storeId/discounts/$discountId',
          params: { storeId: store.id, discountId: saved.id },
          replace: true,
        });
      }
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = DiscountSchema.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      if (error instanceof ApiError && error.problem !== null && error.problem.errors.length > 0) {
        const { errors } = error.problem;
        const placed = errors.flatMap((issue) => {
          const field = discountFieldOf(issue.path, form.getValues());
          return field === null ? [] : [{ field, issue }];
        });
        placed.forEach(({ field, issue }, index) => {
          form.setError(
            field,
            { type: issue.code, message: issue.message, types: { server: true } },
            { shouldFocus: index === 0 },
          );
        });
        if (placed.length === errors.length) return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const submit = (expectedVersion: number) =>
    form.handleSubmit((values) => {
      const request = discountBody(values, conventions, discount);
      if (request.ok) {
        save.mutate({ body: request.body, expectedVersion });
        return;
      }
      request.issues.forEach(({ path, code }, index) => {
        form.setError(path, { type: code }, { shouldFocus: index === 0 });
      });
    });

  const currency = { currency: conventions.currency };
  const targets = { api, storeId: store.id, editable: editable && !save.isPending };
  return (
    <div
      className={cn('flex flex-col gap-6 pb-24', discount === null && 'mx-auto w-full max-w-4xl')}
    >
      <UnsavedChanges when={isDirty && !save.isPending && !save.isSuccess} />
      <PageHeader
        title={discount === null ? t('newTitle') : nameOf(discount)}
        back={
          <Link
            to="/stores/$storeId/discounts"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('back')}
          </Link>
        }
      />
      {conflict === null ? null : (
        <Banner
          tone="warning"
          title={t('conflictTitle')}
          description={t('conflictDescription')}
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setVersion(conflict.version);
                  form.reset(discountValues(conflict, conventions));
                  setConflict(null);
                  void discountSaved(conflict);
                }}
              >
                {t('conflictReload')}
              </Button>
              <Button
                onClick={() => {
                  setVersion(conflict.version);
                  setConflict(null);
                  void submit(conflict.version)();
                }}
              >
                {t('conflictOverwrite')}
              </Button>
            </div>
          }
        />
      )}
      {editable ? null : <Banner title={t('readOnly')} />}
      {discount?.uniqueCodes === true ? (
        <UniqueCodes api={api} store={store} discount={discount} />
      ) : null}
      <div
        className={cn(
          'grid items-start gap-6',
          discount !== null && 'lg:grid-cols-[minmax(0,1fr)_20rem]',
        )}
      >
        <Form
          id={FORM_ID}
          form={form}
          describeError={describeError}
          className="min-w-0 gap-6"
          onSubmit={(event) => void submit(version)(event)}
        >
          <fieldset disabled={!editable || save.isPending} className="contents">
            <Section
              title={t('method')}
              description={t(
                method === 'code'
                  ? 'codeDescription'
                  : method === 'automatic'
                    ? 'automaticDescription'
                    : 'uniqueCodesDescription',
              )}
            >
              <SelectField
                name="method"
                label={t('fields.method')}
                options={methodsOf(discount).map((value) => ({
                  value,
                  label: t(`methods.${messageKeyOf(value)}`),
                }))}
              />
              {method === 'code' ? (
                <TextField
                  name="code"
                  label={t('fields.code')}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                />
              ) : null}
              <TextField
                name="title"
                label={t('fields.title')}
                description={method === 'code' ? t('titleHelp') : t('automaticTitleHelp')}
                autoComplete="off"
              />
              {method === 'automatic' ? (
                <TextField
                  name="priority"
                  inputMode="numeric"
                  label={t('fields.priority')}
                  description={t('priorityHelp')}
                />
              ) : null}
              <CheckboxField
                name="enabled"
                label={method === 'automatic' ? t('fields.enabledAutomatic') : t('fields.enabled')}
              />
            </Section>
            <Section title={t('value')}>
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  name="kind"
                  label={t('fields.kind')}
                  options={KINDS.map((value) => ({
                    value,
                    label: t(`kinds.${messageKeyOf(value)}`),
                  }))}
                  {...(kind === 'free_shipping' ? { description: t('freeShippingHelp') } : {})}
                />
                {kind === 'percentage' ? (
                  <TextField name="percent" inputMode="decimal" label={t('fields.percent')} />
                ) : null}
                {kind === 'fixed_amount' ? (
                  <TextField
                    name="amount"
                    inputMode="decimal"
                    label={t('fields.amount', currency)}
                    description={t('amountHelp')}
                  />
                ) : null}
                {isOffer ? (
                  <TextField
                    name="buyQuantity"
                    inputMode="numeric"
                    label={t('fields.buyQuantity')}
                  />
                ) : null}
              </div>
              {kind === 'free_shipping' ? null : (
                <>
                  <SelectField
                    name="scope"
                    label={isOffer ? t('fields.buyScope') : t('fields.scope')}
                    options={SCOPES.map((value) => ({
                      value,
                      label: isOffer && value === 'order' ? t('scopes.any') : t(`scopes.${value}`),
                    }))}
                  />
                  {scope === 'order' ? null : <Targets key={scope} {...targets} name={scope} />}
                </>
              )}
              {isOffer ? (
                <>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      name="getQuantity"
                      inputMode="numeric"
                      label={t('fields.getQuantity')}
                    />
                    <TextField
                      name="percent"
                      inputMode="decimal"
                      label={t('fields.getPercent')}
                      description={t('getPercentHelp')}
                    />
                  </div>
                  <SelectField
                    name="getScope"
                    label={t('fields.getScope')}
                    description={t('getScopeHelp')}
                    options={SCOPES.map((value) => ({
                      value,
                      label: value === 'order' ? t('scopes.any') : t(`scopes.${value}`),
                    }))}
                  />
                  {getScope === 'order' ? null : (
                    <Targets
                      key={`get-${getScope}`}
                      {...targets}
                      name={getScope === 'products' ? 'getProducts' : 'getCollections'}
                    />
                  )}
                  <TextField
                    name="maxUsesPerOrder"
                    inputMode="numeric"
                    label={t('fields.maxUsesPerOrder')}
                    description={t('maxUsesHelp')}
                  />
                </>
              ) : null}
            </Section>
            <Section title={t('audience')}>
              <SelectField
                name="audience"
                label={t('fields.audience')}
                options={AUDIENCES.map((value) => ({ value, label: t(`audiences.${value}`) }))}
                {...(audience === 'everyone' ? {} : { description: t('audienceHelp') })}
              />
              {audience === 'everyone' ? null : (
                <Targets key={audience} {...targets} name={audience} />
              )}
            </Section>
            <Section title={t('conditions')} description={t('conditionsDescription')}>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  name="minSubtotal"
                  inputMode="decimal"
                  label={t('fields.minSubtotal', currency)}
                />
                <TextField name="minQuantity" inputMode="numeric" label={t('fields.minQuantity')} />
              </div>
            </Section>
            <Section title={t('limits')} description={t('limitsDescription')}>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField name="usageLimit" inputMode="numeric" label={t('fields.usageLimit')} />
                <TextField
                  name="usageLimitPerCustomer"
                  inputMode="numeric"
                  label={t('fields.usageLimitPerCustomer')}
                  description={t('customerHelp')}
                />
              </div>
            </Section>
            <Section title={t('combinations')} description={t('combinationsDescription')}>
              {DISCOUNT_CLASSES.map((value) => (
                <CheckboxField key={value} name={COMBINES[value]} label={t(`combines.${value}`)} />
              ))}
            </Section>
            <Section
              title={t('dates')}
              description={t('datesDescription', { timeZone: conventions.timeZone })}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  name="startsAt"
                  type="datetime-local"
                  label={t('fields.startsAt')}
                  {...(discount === null ? { description: t('startsHelp') } : {})}
                />
                <TextField
                  name="endsAt"
                  type="datetime-local"
                  label={t('fields.endsAt')}
                  description={t('endsHelp')}
                />
              </div>
            </Section>
          </fieldset>
        </Form>
        {discount === null ? null : (
          <Usage api={api} store={store} discount={discount} editable={editable && !isDirty} />
        )}
      </div>
      {editable ? (
        <SaveBar
          visible={isDirty || discount === null}
          message={discount === null ? t('unsavedNew') : t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={discount === null ? t('create') : t('save')}
          onDiscard={() => {
            form.reset();
            if (discount === null) {
              void navigate({
                to: '/stores/$storeId/discounts',
                params: { storeId: store.id },
                ignoreBlocker: true,
              });
            }
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </div>
  );
}

type TargetList =
  'collections' | 'customers' | 'getCollections' | 'getProducts' | 'products' | 'segments';

/** The kind of what a list holds, which its words and its picker follow. */
const KIND_OF = {
  products: 'products',
  getProducts: 'products',
  collections: 'collections',
  getCollections: 'collections',
  segments: 'segments',
  customers: 'customers',
} as const satisfies Record<TargetList, string>;

/** What the discount names, chosen by searching: products, collections, segments, customers. */
function Targets({
  api,
  storeId,
  name,
  editable,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly name: TargetList;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.discounts.editor');
  const describeError = useDescribeError('admin.discounts.editor.errors');
  const [picking, setPicking] = useState(false);
  const { field, fieldState } = useController<DiscountValues, typeof name>({ name });
  const items: readonly DiscountTargetItem[] = field.value;
  const kind = KIND_OF[name];
  const title = t(`targets.add.${kind}`);
  const picker = {
    api,
    storeId,
    open: picking,
    onOpenChange: setPicking,
    title,
    chosen: new Set(items.map(({ id }) => id)),
    confirmLabel: title,
    onConfirm: (added: readonly PickedRecord[]) => {
      field.onChange([...items, ...added.map((item) => ({ id: item.id, title: item.title }))]);
    },
  };
  return (
    <div role="group" aria-label={t(`targets.${name}`)} className="flex flex-col gap-3">
      {items.length === 0 ? (
        <p className="text-sm text-fg-muted">{t(`targets.empty.${kind}`)}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border bg-surface-raised">
          {items.map((item) => {
            const name = item.title ?? t('targets.gone');
            return (
              <li key={item.id} className="flex items-center gap-3 px-3 py-2">
                <span
                  className={
                    item.title === null
                      ? 'min-w-0 flex-1 truncate text-fg-muted'
                      : 'min-w-0 flex-1 truncate font-medium'
                  }
                >
                  {name}
                </span>
                {editable ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('targets.remove', { title: name })}
                    onClick={() => {
                      field.onChange(items.filter(({ id }) => id !== item.id));
                    }}
                  >
                    <XIcon aria-hidden />
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {fieldState.error === undefined ? null : (
        <p role="alert" className="text-sm font-medium text-danger">
          {describeError(kind, fieldState.error)}
        </p>
      )}
      {editable ? (
        <div>
          <Button
            ref={field.ref}
            type="button"
            variant="secondary"
            onClick={() => {
              setPicking(true);
            }}
          >
            <PlusIcon aria-hidden />
            {title}
          </Button>
        </div>
      ) : null}
      {kind === 'products' ? <ProductPicker {...picker} /> : null}
      {kind === 'collections' ? <CollectionPicker {...picker} multiple /> : null}
      {kind === 'segments' ? (
        <RecordPicker
          {...picker}
          queryKey={['stores', storeId, 'segments', 'picker']}
          load={async (query, signal) => {
            const answer = await api.listSegments({ params: { storeId }, query }, { signal });
            const data = answer.data.map(({ id, name: called, customersCount }) => ({
              id,
              title: called,
              description: t('targets.members', { count: customersCount }),
            }));
            return { data, page: answer.page };
          }}
        />
      ) : null}
      {kind === 'customers' ? (
        <RecordPicker
          {...picker}
          queryKey={['stores', storeId, 'customers', 'picker']}
          load={async (query, signal) => {
            const answer = await api.listCustomers({ params: { storeId }, query }, { signal });
            const data = answer.data.map((customer) => ({
              id: customer.id,
              title: customerName(customer),
              description: customer.email,
            }));
            return { data, page: answer.page };
          }}
        />
      ) : null}
    </div>
  );
}

/** Whether shoppers can use it now, how often it was used, and deleting it while it was not. */
function Usage({
  api,
  store,
  discount,
  editable,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly discount: Discount;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.discounts.editor');
  const tDiscounts = useTranslations('admin.discounts');
  const tDialog = useTranslations('ui.dialog');
  const formatters = useStoreFormatters();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [asking, setAsking] = useState(false);
  const { state, usedCount, usageLimit, startsAt, endsAt } = discount;
  const code = nameOf(discount);
  const remove = useMutation({
    mutationFn: () =>
      api.deleteDiscount({
        params: { storeId: store.id, discountId: discount.id },
        expectedVersion: discount.version,
      }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setAsking(false);
      toast({ title: t('deleted', { code }), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'discounts', 'list'] });
      void navigate({
        to: '/stores/$storeId/discounts',
        params: { storeId: store.id },
        ignoreBlocker: true,
      });
    },
    onError: (error) => {
      setAsking(false);
      // It was used in the meantime.
      const description =
        problemCodeOf(error) === 'conflict' ? t('keptOnceUsed') : describeFailure(error);
      toast({ title: t('deleteFailed'), description, tone: 'danger' });
    },
  });
  const date = formatters.dateTime(
    new Date(state === 'expired' && endsAt !== null ? endsAt : startsAt),
  );
  return (
    <Section title={t('usage')}>
      <div className="flex flex-col gap-1">
        <div>
          <Badge tone={DISCOUNT_TONES[state]}>{tDiscounts(`states.${state}`)}</Badge>
        </div>
        <p className="text-sm text-fg-muted">{t(`stateHelp.${state}`, { date })}</p>
      </div>
      <p>
        {usageLimit === null
          ? t('usedCount', { count: usedCount })
          : t('usedOfLimit', {
              used: formatters.number(usedCount),
              limit: formatters.number(usageLimit),
            })}
      </p>
      {usedCount > 0 ? (
        <p className="text-sm text-fg-muted">{t('keptOnceUsed')}</p>
      ) : editable ? (
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setAsking(true);
            }}
          >
            <Trash2Icon aria-hidden />
            {t('delete')}
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('deleteTitle', { code })}
        description={t('deleteDescription')}
        confirmLabel={t('deleteConfirm')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        tone="danger"
        pending={remove.isPending}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </Section>
  );
}
