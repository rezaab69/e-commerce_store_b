// The product editor (CAT-001 to CAT-003, P2.6.2; UX §5 "Detail / edit page"): details, rich text,
// images, pricing, inventory, shipping, options and variants, search engine preview and status,
// in one form saved at once. Stock is counted at the default location after the product is saved.
// A save over someone else's change shows the conflict and asks (UX §5 "Save conflicts").
import { ApiError } from '@sb/api-client';
import { PRODUCT_OPTIONS_MAX, PRODUCT_STATUSES, Product as ProductSchema } from '@sb/contracts';
import {
  Badge,
  Banner,
  Button,
  CheckboxField,
  cn,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Form,
  Input,
  Label,
  Page,
  PageHeader,
  SaveBar,
  SelectField,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { RichTextEditor } from '@sb/ui/rich-text';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronLeftIcon,
  CopyIcon,
  ImageIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';
import { type JSX, useEffect, useId, useMemo, useState } from 'react';
import {
  Controller,
  useFieldArray,
  useForm,
  useFormContext,
  useFormState,
  useWatch,
} from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore, Product } from '../api.ts';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { MediaPicker } from '../media/media-picker.tsx';
import { can } from '../shell/navigation.ts';
import { TemplateField } from '../themes/template-field.tsx';
import {
  type Conventions,
  emptyProductValues,
  formPathOf,
  matchVariants,
  type ProductValues,
  requestOf,
  splitValues,
  stockChangesOf,
  valuesOfProduct,
} from './product-form.ts';
import { useRichTextLabels } from './rich-text-labels.ts';
import { Section } from './section.tsx';
import { AmountField, AmountInput } from '../components/amount-field.tsx';
import { useCurrencyUnit } from '../stores/use-store-formatters.ts';
import { TagsField } from '../components/tags-field.tsx';
import { DateField } from '../components/date-input.tsx';

const FORM_ID = 'product-editor';

interface ImageInfo {
  readonly thumbnailUrl: string | null;
  readonly label: string;
}

export interface ProductEditorProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  /** `null` for a new product. */
  readonly product: Product | null;
  /** On hand at the default location by variant; `null` when unknown or not allowed. */
  readonly onHand: ReadonlyMap<string, number> | null;
  readonly conventions: Conventions;
  /** Where the store's pages are: its primary domain. */
  readonly domain: string | null;
}

function imagesOf(product: Product | null): ReadonlyMap<string, ImageInfo> {
  return new Map(
    (product?.media ?? []).map((media) => [
      media.id,
      { thumbnailUrl: media.image?.thumbnailUrl ?? null, label: media.alt ?? '' },
    ]),
  );
}

export function ProductEditor({
  api,
  store,
  product,
  onHand,
  conventions,
  domain,
}: ProductEditorProps): JSX.Element {
  const t = useTranslations('admin.products.editor');
  const tAll = useTranslations();
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const describeError = useDescribeError('admin.products.editor.errors');
  const describeFailure = useDescribeFailure();
  const richTextLabels = useRichTextLabels();
  const editable = can(store, 'products:write');
  const canCount = can(store, 'inventory:write');
  const [version, setVersion] = useState(product?.version ?? 0);
  const [conflict, setConflict] = useState<Product | null>(null);
  const [images, setImages] = useState(() => imagesOf(product));
  const initial = useMemo(
    () => (product === null ? emptyProductValues() : valuesOfProduct(product, onHand, conventions)),
    [product, onHand, conventions],
  );
  const form = useForm<ProductValues>({ defaultValues: initial });
  const { isDirty } = form.formState;

  // The variants follow the options: one per combination (CAT-002).
  useEffect(() => {
    const keys = (variants: readonly { optionValues: readonly string[] }[]) =>
      JSON.stringify(variants.map(({ optionValues }) => optionValues));
    const subscription = form.watch((_values, { name }) => {
      if (!name?.startsWith('options')) return;
      const current = form.getValues('variants');
      const next = matchVariants(form.getValues('options'), current);
      if (keys(next) !== keys(current)) form.setValue('variants', next, { shouldDirty: true });
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [form]);

  const save = useMutation({
    mutationFn: async ({
      values,
      expectedVersion,
    }: {
      values: ProductValues;
      expectedVersion: number;
    }) => {
      const request = requestOf(values, conventions);
      if (!request.ok) throw new Error('The form was checked before saving');
      const params = { storeId: store.id };
      const saved =
        product === null
          ? await api.createProduct({ params, body: request.body })
          : await api.updateProduct({
              params: { ...params, productId: product.id },
              body: request.body,
              expectedVersion,
            });
      const changes = canCount ? stockChangesOf(values, saved) : [];
      let stockFailure: unknown = null;
      if (changes.length > 0) {
        try {
          await api.adjustInventory({
            params,
            body: { reason: product === null ? 'received' : 'correction', changes },
          });
        } catch (error) {
          stockFailure = error;
        }
      }
      return {
        saved,
        stockFailure,
        counted: new Map(changes.map((change) => [change.variantId, change.onHand])),
      };
    },
    meta: { failures: 'local' },
    onSuccess: async ({ saved, stockFailure, counted }, { values }) => {
      setConflict(null);
      setVersion(saved.version);
      queryClient.setQueryData(['stores', store.id, 'products', saved.id], saved);
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'products', 'list'] });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'inventory'] });
      if (stockFailure === null) {
        toast({ title: product === null ? t('created') : t('saved'), tone: 'success' });
      } else {
        toast({
          title: t('stockFailed'),
          description: describeFailure(stockFailure),
          tone: 'danger',
        });
      }
      const stock = new Map(
        values.variants.flatMap((variant) => {
          const id =
            variant.id ??
            saved.variants.find(
              (each) => JSON.stringify(each.optionValues) === JSON.stringify(variant.optionValues),
            )?.id;
          if (id === undefined) return [];
          const value = counted.get(id) ?? variant.onHandBefore;
          return value === null ? [] : [[id, value] as const];
        }),
      );
      form.reset(valuesOfProduct(saved, stockFailure === null ? stock : onHand, conventions));
      if (product === null) {
        void navigate({
          // Leaving is what was asked for; the changes were saved or discarded.
          ignoreBlocker: true,
          to: '/stores/$storeId/products/$productId',
          params: { storeId: store.id, productId: saved.id },
          replace: true,
        });
      }
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = ProductSchema.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      if (error instanceof ApiError && error.problem !== null && error.problem.errors.length > 0) {
        let placed = 0;
        for (const issue of error.problem.errors) {
          const path = formPathOf(issue.path);
          if (path === null) continue;
          form.setError(
            path as never,
            { type: issue.code, message: issue.message, types: { server: true } },
            { shouldFocus: placed === 0 },
          );
          placed += 1;
        }
        const rest = error.problem.errors.filter(({ path }) => formPathOf(path) === null);
        if (rest.length === 0) return;
        toast({
          title: t('saveFailed'),
          description: rest.map(({ message }) => message).join(' '),
          tone: 'danger',
        });
        return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const submit = (expectedVersion: number) =>
    form.handleSubmit((values) => {
      const request = requestOf(values, conventions);
      if (!request.ok) {
        request.issues.forEach(({ path, code }, index) => {
          form.setError(path as never, { type: code }, { shouldFocus: index === 0 });
        });
        return;
      }
      save.mutate({ values, expectedVersion });
    });

  const title = useWatch({ control: form.control, name: 'title' });
  const status = useWatch({ control: form.control, name: 'status' });
  return (
    <Page width="editor" className="pb-24">
      <UnsavedChanges when={isDirty && !save.isPending && !save.isSuccess} />
      <PageHeader
        title={product === null ? t('newTitle') : title.trim() === '' ? product.title : title}
        back={
          <Link
            to="/stores/$storeId/products"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('back')}
          </Link>
        }
        actions={
          product === null ? null : (
            <ProductActions api={api} store={store} product={{ ...product, version }} />
          )
        }
      />
      {conflict === null ? null : (
        <Banner
          tone="warning"
          title={t('conflictTitle')}
          description={t('conflictDescription', { title: conflict.title })}
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setVersion(conflict.version);
                  setImages(imagesOf(conflict));
                  form.reset(valuesOfProduct(conflict, onHand, conventions));
                  setConflict(null);
                }}
              >
                {t('conflictReload')}
              </Button>
              <Button
                onClick={() => {
                  const theirs = conflict.version;
                  setVersion(theirs);
                  setConflict(null);
                  void submit(theirs)();
                }}
              >
                {t('conflictOverwrite')}
              </Button>
            </div>
          }
        />
      )}
      {editable ? null : <Banner title={t('readOnly')} />}
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]"
        onSubmit={(event) => void submit(version)(event)}
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <div className="flex min-w-0 flex-col gap-6">
            <Section title={t('details')}>
              <TextField name="title" label={t('fields.title')} autoComplete="off" />
              <Controller
                control={form.control}
                name="descriptionHtml"
                render={({ field }) => (
                  <RichTextEditor
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    label={t('fields.description')}
                    labels={richTextLabels}
                    disabled={!editable || save.isPending}
                  />
                )}
              />
            </Section>
            <MediaSection
              api={api}
              store={store}
              images={images}
              onImages={(added) => {
                setImages((current) => new Map([...current, ...added]));
              }}
              editable={editable}
            />
            <VariantsSection
              conventions={conventions}
              canCount={canCount}
              showStock={onHand !== null || product === null}
            />
            <SeoSection domain={domain} />
          </div>
          {/* In one column the status comes first: whether the product is on sale at all. */}
          <div className="contents lg:flex lg:flex-col lg:gap-6">
            <Section title={t('status')} className="max-lg:order-first">
              <SelectField
                name="status"
                label={t('fields.status')}
                options={PRODUCT_STATUSES.map((value) => ({
                  value,
                  label: tAll(`admin.products.statuses.${value}`),
                }))}
                description={t(`statusHelp.${status}`)}
              />
              {status === 'draft' ? (
                <DateField
                  name="publishAt"
                  withTime
                  label={t('fields.publishAt')}
                  description={t('publishAtHelp', { timeZone: conventions.timeZone })}
                />
              ) : null}
            </Section>
            <Section title={t('template')}>
              <TemplateField
                api={api}
                store={store}
                type="product"
                name="template"
                current={product?.templateSuffix ?? null}
              />
            </Section>
            <Section title={t('organization')}>
              <TextField name="vendor" label={t('fields.vendor')} autoComplete="off" />
              <TextField name="productType" label={t('fields.productType')} autoComplete="off" />
              <TagsField name="tags" label={t('fields.tags')} description={t('tagsHelp')} />
            </Section>
          </div>
        </fieldset>
      </Form>
      {editable ? (
        <SaveBar
          visible={isDirty || product === null}
          message={product === null ? t('unsavedNew') : t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={product === null ? t('create') : t('save')}
          onDiscard={() => {
            form.reset(initial);
            setImages(imagesOf(product));
            if (product === null) {
              void navigate({
                to: '/stores/$storeId/products',
                params: { storeId: store.id },
                ignoreBlocker: true,
              });
            }
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </Page>
  );
}

/** The product's images, in order: the first is featured. Reordered with buttons (UX §10). */
function MediaSection({
  api,
  store,
  images,
  onImages,
  editable,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly images: ReadonlyMap<string, ImageInfo>;
  readonly onImages: (added: ReadonlyMap<string, ImageInfo>) => void;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.products.editor.media');
  const form = useFormContext<ProductValues>();
  const media = useWatch({ control: form.control, name: 'media' });
  const [picking, setPicking] = useState(false);
  const set = (next: readonly string[]) => {
    form.setValue('media', next, { shouldDirty: true });
  };
  const move = (index: number, by: -1 | 1) => {
    const next = [...media];
    const [item] = next.splice(index, 1);
    if (item === undefined) return;
    next.splice(index + by, 0, item);
    set(next);
  };
  return (
    <Section
      title={t('title')}
      description={t('description')}
      actions={
        editable && can(store, 'media:read') ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setPicking(true);
            }}
          >
            <PlusIcon aria-hidden />
            {t('add')}
          </Button>
        ) : null
      }
    >
      {media.length === 0 ? (
        <EmptyState variant="inset" icon={<ImageIcon aria-hidden />} title={t('empty')} />
      ) : (
        <ol className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
          {media.map((id, index) => {
            const image = images.get(id);
            const name = t('imageName', { position: index + 1 });
            return (
              <li key={id} className="flex flex-col gap-2 rounded-md border border-border p-2">
                <span className="relative flex aspect-square items-center justify-center overflow-hidden rounded-sm bg-surface-sunken">
                  {image?.thumbnailUrl ? (
                    <img
                      src={image.thumbnailUrl}
                      alt={image.label}
                      width={320}
                      height={320}
                      className="size-full object-cover"
                    />
                  ) : (
                    <ImageIcon aria-hidden className="size-6 text-fg-muted" />
                  )}
                  {index === 0 ? (
                    <Badge tone="accent" className="absolute start-1 top-1">
                      {t('featured')}
                    </Badge>
                  ) : null}
                </span>
                {editable ? (
                  <div className="flex justify-between">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11"
                      aria-label={t('moveEarlier', { name })}
                      disabled={index === 0}
                      onClick={() => {
                        move(index, -1);
                      }}
                    >
                      <ArrowLeftIcon aria-hidden className="rtl:rotate-180" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11"
                      aria-label={t('moveLater', { name })}
                      disabled={index === media.length - 1}
                      onClick={() => {
                        move(index, 1);
                      }}
                    >
                      <ArrowRightIcon aria-hidden className="rtl:rotate-180" />
                    </Button>
                    <Button
                      type="button"
                      variant="danger-ghost"
                      size="icon"
                      className="size-11"
                      aria-label={t('remove', { name })}
                      onClick={() => {
                        set(media.filter((each) => each !== id));
                      }}
                    >
                      <Trash2Icon aria-hidden />
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      <MediaPicker
        api={api}
        storeId={store.id}
        open={picking}
        onOpenChange={setPicking}
        multiple
        title={t('pickerTitle')}
        confirmLabel={(count) => t('pickerConfirm', { count })}
        initialSelected={media}
        canUpload={can(store, 'media:write')}
        onConfirm={(ids, known) => {
          onImages(
            new Map(
              [...known.values()].map((each) => [
                each.id,
                { thumbnailUrl: each.image?.thumbnailUrl ?? null, label: each.alt ?? '' },
              ]),
            ),
          );
          set(ids);
        }}
      />
    </Section>
  );
}

/** A field of the variants table: labelled for assistive technology, its error below it. */
function CellField({
  name,
  label,
  inputMode,
}: {
  readonly name: `variants.${number}.${'price' | 'sku' | 'onHand'}`;
  readonly label: string;
  readonly inputMode?: 'decimal' | 'numeric';
}): JSX.Element {
  const id = useId();
  const form = useFormContext<ProductValues>();
  const describe = useDescribeError('admin.products.editor.errors');
  const state = useFormState({ control: form.control, name });
  const { error } = form.getFieldState(name, state);
  const Field = inputMode === 'decimal' ? AmountInput : Input;
  // As wide as a long amount or SKU; the table scrolls beside the variant's name.
  const width = { decimal: 'min-w-36', numeric: 'min-w-24', text: 'min-w-44' }[inputMode ?? 'text'];
  return (
    <div className={cn('flex flex-col gap-1', width)}>
      <Field
        aria-label={label}
        aria-invalid={error !== undefined}
        aria-describedby={error === undefined ? undefined : `${id}-error`}
        autoComplete="off"
        {...(inputMode === undefined ? {} : { inputMode })}
        {...form.register(name)}
      />
      {error === undefined ? null : (
        <p id={`${id}-error`} className="text-xs font-medium text-danger">
          {describe(name, error)}
        </p>
      )}
    </div>
  );
}

/**
 * Options and variants (CAT-002): up to three options with their values; the variants follow, and
 * their price, SKU and stock are edited in the table. A product without options has its one
 * variant's fields in Pricing, Inventory and Shipping.
 */
function VariantsSection({
  conventions,
  canCount,
  showStock,
}: {
  readonly conventions: Conventions;
  readonly canCount: boolean;
  readonly showStock: boolean;
}): JSX.Element {
  const t = useTranslations('admin.products.editor');
  const form = useFormContext<ProductValues>();
  const options = useFieldArray({ control: form.control, name: 'options' });
  const variants = useWatch({ control: form.control, name: 'variants' });
  const optionValues = useWatch({ control: form.control, name: 'options' });
  const [editing, setEditing] = useState<number | null>(null);
  const multiple = variants.length > 1 || (variants[0]?.optionValues.length ?? 0) > 0;
  const stock = showStock && canCount;

  return (
    <>
      <Section title={t('optionsTitle')} description={t('optionsDescription')}>
        {options.fields.length === 0 ? null : (
          <ul className="flex flex-col gap-4">
            {options.fields.map((field, index) => (
              <li
                key={field.id}
                className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-start"
              >
                <TextField
                  name={`options.${String(index)}.name`}
                  label={t('optionName', { position: index + 1 })}
                  autoComplete="off"
                />
                <TextField
                  name={`options.${String(index)}.values`}
                  label={t('optionValues', { position: index + 1 })}
                  description={t('optionValuesHelp', {
                    count: splitValues(optionValues[index]?.values ?? '').length,
                  })}
                  autoComplete="off"
                />
                <Button
                  type="button"
                  variant="danger-ghost"
                  size="icon"
                  className="sm:mt-6"
                  aria-label={t('removeOption', { position: index + 1 })}
                  onClick={() => {
                    options.remove(index);
                  }}
                >
                  <Trash2Icon aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {options.fields.length < PRODUCT_OPTIONS_MAX ? (
          <Button
            type="button"
            variant="secondary"
            className="self-start"
            onClick={() => {
              options.append({ name: '', values: '' });
            }}
          >
            <PlusIcon aria-hidden />
            {options.fields.length === 0 ? t('addOptions') : t('addOption')}
          </Button>
        ) : null}
      </Section>
      {multiple ? (
        <Section title={t('variantsTitle', { count: variants.length })}>
          <ApplyToAll stock={stock} />
          <Table stickyStart>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col">{t('columns.variant')}</TableHead>
                <TableHead scope="col">{t('columns.price')}</TableHead>
                <TableHead scope="col">{t('columns.sku')}</TableHead>
                {stock ? <TableHead scope="col">{t('columns.onHand')}</TableHead> : null}
                <TableHead scope="col">
                  <span className="sr-only">{t('columns.more')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {variants.map((variant, index) => {
                const name = variant.optionValues.join(' / ');
                return (
                  <TableRow key={variant.id ?? name}>
                    <TableCell className="max-w-36 min-w-28 font-medium break-words sm:max-w-56">
                      <bdi>{name}</bdi>
                    </TableCell>
                    <TableCell>
                      <CellField
                        name={`variants.${index}.price`}
                        label={t('priceOf', { variant: name })}
                        inputMode="decimal"
                      />
                    </TableCell>
                    <TableCell>
                      <CellField
                        name={`variants.${index}.sku`}
                        label={t('skuOf', { variant: name })}
                      />
                    </TableCell>
                    {stock ? (
                      <TableCell>
                        {variant.tracked ? (
                          <CellField
                            name={`variants.${index}.onHand`}
                            label={t('onHandOf', { variant: name })}
                            inputMode="numeric"
                          />
                        ) : (
                          <span className="text-sm text-fg-muted">{t('notTracked')}</span>
                        )}
                      </TableCell>
                    ) : null}
                    <TableCell>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-label={t('editVariant', { variant: name })}
                        onClick={() => {
                          setEditing(index);
                        }}
                      >
                        <PencilIcon aria-hidden />
                        {t('edit')}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <VariantDialog
            index={editing}
            conventions={conventions}
            onClose={() => {
              setEditing(null);
            }}
          />
        </Section>
      ) : (
        <>
          <Section title={t('pricing')}>
            <div className="grid gap-4 sm:grid-cols-3">
              <PriceFields index={0} conventions={conventions} />
            </div>
          </Section>
          <Section title={t('inventory')}>
            <InventoryFields index={0} stock={stock} />
          </Section>
          <Section title={t('shipping')}>
            <ShippingFields index={0} conventions={conventions} />
          </Section>
        </>
      )}
    </>
  );
}

function PriceFields({
  index,
  conventions,
}: {
  readonly index: number;
  readonly conventions: Conventions;
}): JSX.Element {
  const t = useTranslations('admin.products.editor');
  const currency = useCurrencyUnit(conventions.currency);
  return (
    <>
      <AmountField
        name={`variants.${String(index)}.price`}
        label={t('fields.price', { currency })}
      />
      <AmountField
        name={`variants.${String(index)}.compareAtPrice`}
        label={t('fields.compareAtPrice', { currency })}
        description={t('compareAtHelp')}
      />
      <AmountField
        name={`variants.${String(index)}.cost`}
        label={t('fields.cost', { currency })}
        description={t('costHelp')}
      />
      <CheckboxField
        name={`variants.${String(index)}.taxable`}
        label={t('fields.taxable')}
        className="sm:col-span-3"
      />
    </>
  );
}

function InventoryFields({
  index,
  stock,
}: {
  readonly index: number;
  readonly stock: boolean;
}): JSX.Element {
  const t = useTranslations('admin.products.editor');
  const form = useFormContext<ProductValues>();
  const tracked = useWatch({ control: form.control, name: `variants.${index}.tracked` });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField
        name={`variants.${String(index)}.sku`}
        label={t('fields.sku')}
        autoComplete="off"
      />
      <TextField
        name={`variants.${String(index)}.barcode`}
        label={t('fields.barcode')}
        autoComplete="off"
      />
      <CheckboxField
        name={`variants.${String(index)}.tracked`}
        label={t('fields.tracked')}
        className="sm:col-span-2"
      />
      {tracked ? (
        <>
          {stock ? (
            <TextField
              name={`variants.${String(index)}.onHand`}
              label={t('fields.onHand')}
              description={t('onHandHelp')}
              inputMode="numeric"
              autoComplete="off"
            />
          ) : null}
          <CheckboxField
            name={`variants.${String(index)}.continueSelling`}
            label={t('fields.continueSelling')}
            description={t('continueSellingHelp')}
            className="sm:col-span-2"
          />
          <TextField
            name={`variants.${String(index)}.lowStockThreshold`}
            label={t('fields.lowStockThreshold')}
            description={t('lowStockHelp')}
            inputMode="numeric"
            autoComplete="off"
          />
        </>
      ) : null}
    </div>
  );
}

function ShippingFields({
  index,
  conventions,
}: {
  readonly index: number;
  readonly conventions: Conventions;
}): JSX.Element {
  const t = useTranslations('admin.products.editor');
  const form = useFormContext<ProductValues>();
  const ships = useWatch({ control: form.control, name: `variants.${index}.requiresShipping` });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <CheckboxField
        name={`variants.${String(index)}.requiresShipping`}
        label={t('fields.requiresShipping')}
        className="sm:col-span-2"
      />
      {ships ? (
        <TextField
          name={`variants.${String(index)}.weight`}
          label={t('fields.weight', { unit: conventions.weightUnit })}
          inputMode="decimal"
          autoComplete="off"
        />
      ) : null}
    </div>
  );
}

/** Every field of one variant, beyond those of the table. */
function VariantDialog({
  index,
  conventions,
  onClose,
}: {
  readonly index: number | null;
  readonly conventions: Conventions;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.products.editor');
  const tDialog = useTranslations('ui.dialog');
  const form = useFormContext<ProductValues>();
  const variants = useWatch({ control: form.control, name: 'variants' });
  const variant = index === null ? undefined : variants[index];
  return (
    <Dialog
      open={variant !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        closeLabel={tDialog('close')}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
      >
        {variant === undefined || index === null ? null : (
          <div className="flex flex-col gap-6">
            <DialogHeader>
              <DialogTitle>
                {t('variantTitle', { variant: variant.optionValues.join(' / ') })}
              </DialogTitle>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-3">
              <PriceFields index={index} conventions={conventions} />
            </div>
            <InventoryFields index={index} stock={false} />
            <ShippingFields index={index} conventions={conventions} />
            <DialogFooter>
              <Button type="button" onClick={onClose}>
                {t('done')}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Sets one price, or one quantity, on every variant at once: fewer steps for J2. */
function ApplyToAll({ stock }: { readonly stock: boolean }): JSX.Element {
  const t = useTranslations('admin.products.editor');
  const form = useFormContext<ProductValues>();
  const priceId = useId();
  const quantityId = useId();
  const [price, setPrice] = useState('');
  const [quantity, setQuantity] = useState('');
  const apply = (field: 'price' | 'onHand', value: string) => {
    if (value.trim() === '') return;
    form.getValues('variants').forEach((variant, index) => {
      if (field === 'onHand' && !variant.tracked) return;
      form.setValue(`variants.${index}.${field}`, value.trim(), { shouldDirty: true });
    });
  };
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor={priceId}>{t('allPrices')}</Label>
        <div className="flex gap-2">
          <AmountInput
            id={priceId}
            className="w-32"
            value={price}
            onChange={(event) => {
              setPrice(event.target.value);
            }}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              apply('price', price);
            }}
          >
            {t('applyPrice')}
          </Button>
        </div>
      </div>
      {stock ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={quantityId}>{t('allQuantities')}</Label>
          <div className="flex gap-2">
            <Input
              id={quantityId}
              className="w-32"
              inputMode="numeric"
              value={quantity}
              onChange={(event) => {
                setQuantity(event.target.value);
              }}
            />
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                apply('onHand', quantity);
              }}
            >
              {t('applyQuantity')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The text of rich text, for the preview. */
function plainText(html: string): string {
  return new DOMParser()
    .parseFromString(html, 'text/html')
    .body.textContent.replace(/\s+/gu, ' ')
    .trim();
}

/** A handle as the API would make it from the title: words of letters and digits, hyphenated. */
function handlePreview(title: string): string {
  return title
    .toLocaleLowerCase()
    .split(/[^\p{L}\p{M}\p{Nd}]+/u)
    .filter(Boolean)
    .join('-');
}

/** What a search engine shows (P2.6.2): the page title, the address and the description. */
function SeoSection({ domain }: { readonly domain: string | null }): JSX.Element {
  const t = useTranslations('admin.products.editor.seo');
  const form = useFormContext<ProductValues>();
  const [title, seoTitle, handle, seoDescription, descriptionHtml] = useWatch({
    control: form.control,
    name: ['title', 'seoTitle', 'handle', 'seoDescription', 'descriptionHtml'],
  });
  const shownHandle =
    handle.trim() === '' ? handlePreview(title) : handle.trim().toLocaleLowerCase();
  const description =
    seoDescription.trim() === '' ? plainText(descriptionHtml) : seoDescription.trim();
  const id = useId();
  return (
    <Section title={t('title')} description={t('description')}>
      <figure
        aria-labelledby={id}
        className="flex flex-col gap-1 rounded-md border border-border p-4"
      >
        <figcaption id={id} className="sr-only">
          {t('preview')}
        </figcaption>
        <span className="truncate text-sm text-fg-muted" dir="ltr">
          {domain === null ? '' : `https://${domain}/products/${shownHandle}`}
        </span>
        <span className="text-lg text-accent" dir="auto">
          {seoTitle.trim() === '' ? title || t('untitled') : seoTitle}
        </span>
        <span className="line-clamp-2 text-sm text-fg-muted" dir="auto">
          {description === '' ? t('noDescription') : description}
        </span>
      </figure>
      <TextField
        name="seoTitle"
        label={t('fields.title')}
        description={t('titleHelp')}
        autoComplete="off"
      />
      <TextareaField
        name="seoDescription"
        label={t('fields.description')}
        description={t('descriptionHelp')}
        rows={3}
      />
      <TextField
        name="handle"
        label={t('fields.handle')}
        description={t('handleHelp')}
        autoComplete="off"
        dir="auto"
      />
    </Section>
  );
}

/** Duplicating and deleting a product (CAT-009). */
function ProductActions({
  api,
  store,
  product,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly product: Product;
}): JSX.Element {
  const t = useTranslations('admin.products.editor');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [deleting, setDeleting] = useState(false);
  const params = { storeId: store.id, productId: product.id };
  const duplicate = useMutation({
    mutationFn: () => api.duplicateProduct({ params, body: { status: 'draft' } }),
    meta: { failures: 'local' },
    onSuccess: async (copy) => {
      toast({ title: t('duplicated'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'products', 'list'] });
      void navigate({
        // Leaving is what was asked for; the changes were saved or discarded.
        ignoreBlocker: true,
        to: '/stores/$storeId/products/$productId',
        params: { storeId: store.id, productId: copy.id },
      });
    },
    onError: (error) => {
      toast({ title: t('duplicateFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteProduct({ params, expectedVersion: product.version }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setDeleting(false);
      toast({ title: t('deleted', { title: product.title }), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'products', 'list'] });
      void navigate({
        to: '/stores/$storeId/products',
        params: { storeId: store.id },
        ignoreBlocker: true,
      });
    },
    onError: (error) => {
      setDeleting(false);
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <div className="flex flex-wrap gap-2">
      {can(store, 'products:write') ? (
        <Button
          variant="secondary"
          disabled={duplicate.isPending}
          onClick={() => {
            duplicate.mutate();
          }}
        >
          <CopyIcon aria-hidden />
          {t('duplicate')}
        </Button>
      ) : null}
      {can(store, 'products:delete') ? (
        <Button
          variant="danger-outline"
          onClick={() => {
            setDeleting(true);
          }}
        >
          <Trash2Icon aria-hidden />
          {t('delete')}
        </Button>
      ) : null}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle', { title: product.title })}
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
    </div>
  );
}
