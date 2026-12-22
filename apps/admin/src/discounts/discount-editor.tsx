// A discount's page (DSC-001, DSC-002; P4.5.5): the code, what it takes off and off what, its
// conditions, limits and dates, and how often it was used. A new discount has the same form.
import { ApiError } from '@sb/api-client';
import { Discount as DiscountSchema } from '@sb/contracts';
import {
  Badge,
  Banner,
  Button,
  CheckboxField,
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
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { messageKeyOf, problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';
import { useStoreFormatters } from '../stores/use-store-formatters.ts';
import {
  discountBody,
  type DiscountConventions,
  discountFieldOf,
  type DiscountTargetItem,
  type DiscountValues,
  discountValues,
} from './discount-form.ts';
import { DISCOUNT_TONES } from './discount-text.ts';

const FORM_ID = 'discount-editor';
const KINDS = ['percentage', 'fixed_amount', 'free_shipping'] as const;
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
  const scope = useWatch({ control: form.control, name: 'scope' });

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
  return (
    <div className="flex flex-col gap-6 pb-24">
      <UnsavedChanges when={isDirty && !save.isPending && !save.isSuccess} />
      <PageHeader
        title={discount === null ? t('newTitle') : discount.code}
        back={
          <Link
            to="/stores/$storeId/discounts"
            params={{ storeId: store.id }}
            className="inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"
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
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Form
          id={FORM_ID}
          form={form}
          describeError={describeError}
          className="min-w-0 gap-6"
          onSubmit={(event) => void submit(version)(event)}
        >
          <fieldset disabled={!editable || save.isPending} className="contents">
            <Section title={t('code')} description={t('codeDescription')}>
              <TextField
                name="code"
                label={t('fields.code')}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
              />
              <TextField
                name="title"
                label={t('fields.title')}
                description={t('titleHelp')}
                autoComplete="off"
              />
              <CheckboxField name="enabled" label={t('fields.enabled')} />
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
              </div>
              {kind === 'free_shipping' ? null : (
                <>
                  <SelectField
                    name="scope"
                    label={t('fields.scope')}
                    options={SCOPES.map((value) => ({ value, label: t(`scopes.${value}`) }))}
                  />
                  {scope === 'order' ? null : (
                    <Targets
                      key={scope}
                      api={api}
                      storeId={store.id}
                      scope={scope}
                      editable={editable && !save.isPending}
                    />
                  )}
                </>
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

/** The products or collections the discount applies to, chosen by searching the catalog. */
function Targets({
  api,
  storeId,
  scope,
  editable,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly scope: 'products' | 'collections';
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.discounts.editor');
  const describeError = useDescribeError('admin.discounts.editor.errors');
  const [picking, setPicking] = useState(false);
  const { field, fieldState } = useController<DiscountValues, typeof scope>({ name: scope });
  const items: readonly DiscountTargetItem[] = field.value;
  const chosen = new Set(items.map(({ id }) => id));
  const products = scope === 'products';
  const title = products ? t('targets.addProducts') : t('targets.addCollections');
  const picker = {
    api,
    storeId,
    open: picking,
    onOpenChange: setPicking,
    title,
    chosen,
    confirmLabel: title,
    onConfirm: (added: readonly { readonly id: string; readonly title: string }[]) => {
      field.onChange([...items, ...added.map((item) => ({ id: item.id, title: item.title }))]);
    },
  };
  return (
    <div role="group" aria-label={t(`targets.${scope}`)} className="flex flex-col gap-3">
      {items.length === 0 ? (
        <p className="text-sm text-fg-muted">
          {products ? t('targets.emptyProducts') : t('targets.emptyCollections')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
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
          {describeError(scope, fieldState.error)}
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
      {products ? <ProductPicker {...picker} /> : <CollectionPicker {...picker} multiple />}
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
  const { state, usedCount, usageLimit, startsAt, endsAt, code } = discount;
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
