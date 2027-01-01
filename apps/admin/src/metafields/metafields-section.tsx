// The store's own fields of one record (CAT-010; P6.8.1), on the page of a product, a collection, a
// customer or an order: a form of its own, since the values are saved apart from the record. There
// is nothing to see while the store has no field for this kind of record.
import {
  Button,
  type DescribeError,
  Form,
  LoadingState,
  SelectField,
  Skeleton,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { RichTextEditor } from '@sb/ui/rich-text';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { Controller, useForm, useFormState } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import {
  type AdminApi,
  type MeStore,
  type MetafieldDefinition,
  metafieldDefinitionsQuery,
} from '../api.ts';
import { useRichTextLabels } from '../catalog/rich-text-labels.ts';
import { Section } from '../catalog/section.tsx';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { applyFieldIssues, messageKeyOf, optionalMessage, useDescribeFailure } from '../errors.ts';
import { MediaPicker } from '../media/media-picker.tsx';
import { LoadFailed } from '../settings/settings-page.tsx';
import { can } from '../shell/navigation.ts';
import {
  changesOf,
  hasChoice,
  type Metafield,
  type MetafieldValues,
  NOTHING,
  type OwnerType,
  valuesOf,
} from './metafield-form.ts';
import { DateField } from '../components/date-input.tsx';

/** Reading and writing the fields of each kind of record, and who may write them. */
const OWNERS = {
  product: {
    write: 'products:write',
    read: (api: AdminApi, storeId: string, productId: string, signal: AbortSignal) =>
      api.getProductMetafields({ params: { storeId, productId } }, { signal }),
    save: (api: AdminApi, storeId: string, productId: string, body: Body) =>
      api.updateProductMetafields({ params: { storeId, productId }, body }),
  },
  variant: {
    write: 'products:write',
    read: (api: AdminApi, storeId: string, variantId: string, signal: AbortSignal) =>
      api.getVariantMetafields({ params: { storeId, variantId } }, { signal }),
    save: (api: AdminApi, storeId: string, variantId: string, body: Body) =>
      api.updateVariantMetafields({ params: { storeId, variantId }, body }),
  },
  collection: {
    write: 'collections:write',
    read: (api: AdminApi, storeId: string, collectionId: string, signal: AbortSignal) =>
      api.getCollectionMetafields({ params: { storeId, collectionId } }, { signal }),
    save: (api: AdminApi, storeId: string, collectionId: string, body: Body) =>
      api.updateCollectionMetafields({ params: { storeId, collectionId }, body }),
  },
  customer: {
    write: 'customers:write',
    read: (api: AdminApi, storeId: string, customerId: string, signal: AbortSignal) =>
      api.getCustomerMetafields({ params: { storeId, customerId } }, { signal }),
    save: (api: AdminApi, storeId: string, customerId: string, body: Body) =>
      api.updateCustomerMetafields({ params: { storeId, customerId }, body }),
  },
  order: {
    write: 'orders:write',
    read: (api: AdminApi, storeId: string, orderId: string, signal: AbortSignal) =>
      api.getOrderMetafields({ params: { storeId, orderId } }, { signal }),
    save: (api: AdminApi, storeId: string, orderId: string, body: Body) =>
      api.updateOrderMetafields({ params: { storeId, orderId }, body }),
  },
} as const;

type Body = Parameters<AdminApi['updateProductMetafields']>[0]['body'];

interface SectionProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly ownerType: OwnerType;
  readonly ownerId: string;
  /** Instead of the usual one. */
  readonly title?: string;
}

export function MetafieldsSection(props: SectionProps): JSX.Element | null {
  const { api, store, ownerType, ownerId, title } = props;
  const t = useTranslations('admin.metafields');
  const queryKey = ['stores', store.id, 'metafields', ownerType, ownerId] as const;
  const metafields = useQuery({
    queryKey,
    queryFn: ({ signal }) => OWNERS[ownerType].read(api, store.id, ownerId, signal),
  });
  if (metafields.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-24 w-full" />
      </LoadingState>
    );
  }
  if (metafields.isError) {
    return (
      <LoadFailed
        title={t('loadFailed')}
        retryLabel={t('retry')}
        error={metafields.error}
        retry={() => void metafields.refetch()}
      />
    );
  }
  const { data } = metafields.data;
  if (data.length === 0) return null;
  return (
    <Section title={title ?? t('title')} description={t('sectionHelp')}>
      <MetafieldsForm {...props} metafields={data} queryKey={queryKey} />
    </Section>
  );
}

function MetafieldsForm({
  api,
  store,
  ownerType,
  ownerId,
  metafields,
  queryKey,
}: SectionProps & {
  readonly metafields: readonly Metafield[];
  readonly queryKey: readonly string[];
}): JSX.Element {
  const t = useTranslations('admin.metafields');
  const locale = useLocale();
  const formId = useId();
  const toast = useToast();
  const queryClient = useQueryClient();
  const tAll = useTranslations();
  // By what is wrong alone: the store named the fields, and the API's sentences are English.
  const describeError: DescribeError = (_name, { type }) => {
    const code = messageKeyOf(type);
    return (
      optionalMessage(tAll, `admin.metafields.valueErrors.${code}`) ??
      optionalMessage(tAll, `admin.fieldErrors.${code}`) ??
      tAll('admin.fieldErrors.invalid')
    );
  };
  const describeFailure = useDescribeFailure();
  const owner = OWNERS[ownerType];
  const editable = can(store, owner.write);
  const form = useForm<{ values: MetafieldValues }>({
    defaultValues: { values: valuesOf(metafields, locale) },
  });
  const { isDirty } = useFormState({ control: form.control });
  const save = useMutation({
    mutationFn: (values: Body['values']) => owner.save(api, store.id, ownerId, { values }),
    meta: { failures: 'local' },
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKey, saved);
      form.reset({ values: valuesOf(saved.data, locale) });
      toast({ title: t('saved'), tone: 'success' });
    },
    onError: (error) => {
      const fields = metafields.map(({ definition }) => `values.${definition.key}` as const);
      const before = applyFieldIssues(error, form.setError, fields);
      if (before.length === 0 && Object.keys(form.formState.errors).length > 0) return;
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const submit = form.handleSubmit(({ values }) => {
    const changes = changesOf(metafields, values, locale);
    if (changes.ok) {
      save.mutate(changes.values);
      return;
    }
    changes.keys.forEach((key, index) => {
      form.setError(`values.${key}`, { type: 'invalid_number' }, { shouldFocus: index === 0 });
    });
  });
  return (
    <>
      <UnsavedChanges when={isDirty && !save.isPending} />
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          {metafields.map(({ definition }) => (
            <Field
              key={definition.id}
              api={api}
              store={store}
              definition={definition}
              editable={editable && !save.isPending}
            />
          ))}
          {editable ? (
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="secondary" disabled={!isDirty || save.isPending}>
                {t('saveValues')}
              </Button>
              {isDirty ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    form.reset();
                  }}
                >
                  {t('discard')}
                </Button>
              ) : null}
            </div>
          ) : null}
        </fieldset>
      </Form>
    </>
  );
}

function Field({
  api,
  store,
  definition,
  editable,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly definition: MetafieldDefinition;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.metafields');
  const richTextLabels = useRichTextLabels();
  const { key, name: label, type, rules } = definition;
  const name = `values.${key}`;
  const description = definition.description === '' ? {} : { description: definition.description };
  if (hasChoice(definition)) {
    const options =
      type === 'boolean'
        ? [
            { value: 'yes', label: t('yes') },
            { value: 'no', label: t('no') },
          ]
        : rules.choices.map((value) => ({ value, label: value }));
    return (
      <SelectField
        name={name}
        label={label}
        options={[{ value: NOTHING, label: t('nothing') }, ...options]}
        {...description}
      />
    );
  }
  switch (type) {
    case 'rich_text':
      return (
        <Controller
          name={name}
          render={({ field }) => (
            <RichTextEditor
              // Verified boundary: every value of this form is a text.
              value={field.value as string}
              onChange={field.onChange}
              onBlur={field.onBlur}
              label={label}
              labels={richTextLabels}
              disabled={!editable}
            />
          )}
        />
      );
    case 'image':
      return (
        <Controller
          name={name}
          render={({ field }) => (
            <ImageField
              api={api}
              store={store}
              label={label}
              value={field.value as string}
              onChange={field.onChange}
              editable={editable}
            />
          )}
        />
      );
    case 'multiline_text':
      return <TextareaField name={name} label={label} rows={4} dir="auto" {...description} />;
    case 'date':
      return <DateField name={name} label={label} {...description} />;
    case 'number':
      return <TextField name={name} inputMode="decimal" label={label} {...description} />;
    case 'url':
      return (
        <TextField
          name={name}
          inputMode="url"
          dir="ltr"
          label={label}
          description={definition.description === '' ? t('urlHelp') : definition.description}
        />
      );
    case 'color':
      return (
        <TextField
          name={name}
          dir="ltr"
          label={label}
          description={definition.description === '' ? t('colorHelp') : definition.description}
        />
      );
    case 'boolean':
    case 'text':
    default:
      return <TextField name={name} label={label} dir="auto" {...description} />;
  }
}

function ImageField({
  api,
  store,
  label,
  value,
  onChange,
  editable,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly label: string;
  /** Of the media library; empty for none. */
  readonly value: string;
  readonly onChange: (mediaId: string) => void;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.metafields');
  const [picking, setPicking] = useState(false);
  const media = useQuery({
    queryKey: ['stores', store.id, 'media', value] as const,
    queryFn: ({ signal }) =>
      api.getMedia({ params: { storeId: store.id, mediaId: value } }, { signal }),
    enabled: value !== '' && can(store, 'media:read'),
  });
  const image = value === '' ? null : (media.data?.image ?? null);
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-wrap items-center gap-3">
        {image === null ? null : (
          <img
            src={image.thumbnailUrl}
            alt={media.data?.alt ?? ''}
            className="max-h-20 max-w-40 rounded-md border border-border object-contain"
          />
        )}
        {editable && can(store, 'media:read') ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setPicking(true);
            }}
          >
            {value === '' ? t('chooseImage') : t('replaceImage')}
          </Button>
        ) : null}
        {editable && value !== '' ? (
          <Button
            type="button"
            variant="danger-ghost"
            onClick={() => {
              onChange('');
            }}
          >
            {t('removeImage')}
          </Button>
        ) : null}
      </div>
      <MediaPicker
        api={api}
        storeId={store.id}
        open={picking}
        onOpenChange={setPicking}
        multiple={false}
        title={t('chooseImage')}
        confirmLabel={() => t('useImage')}
        initialSelected={value === '' ? [] : [value]}
        canUpload={can(store, 'media:write')}
        onConfirm={([mediaId]) => {
          setPicking(false);
          if (mediaId !== undefined) onChange(mediaId);
        }}
      />
    </div>
  );
}

/** The fields of a product's variants, one variant at a time. */
export function VariantMetafields({
  api,
  store,
  variants,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly variants: readonly { readonly id: string; readonly optionValues: readonly string[] }[];
}): JSX.Element | null {
  const t = useTranslations('admin.metafields');
  const [chosen, setChosen] = useState<string | null>(null);
  const id = useId();
  const definitions = useQuery(metafieldDefinitionsQuery(api, store.id));
  const variant = variants.find((one) => one.id === chosen) ?? variants[0];
  const isUsed = definitions.data?.data.some(({ ownerType }) => ownerType === 'variant') ?? false;
  if (variant === undefined || !isUsed) return null;
  return (
    <>
      {variants.length === 1 ? null : (
        <label htmlFor={id} className="flex flex-col gap-1.5 text-sm font-medium">
          {t('variant')}
          <select
            id={id}
            value={variant.id}
            className="h-10 rounded-md border border-border-strong bg-surface px-3 text-sm"
            onChange={(event) => {
              setChosen(event.currentTarget.value);
            }}
          >
            {variants.map(({ id: variantId, optionValues }) => (
              <option key={variantId} value={variantId}>
                {optionValues.join(' / ')}
              </option>
            ))}
          </select>
        </label>
      )}
      <MetafieldsSection
        // Another variant is another form.
        key={variant.id}
        api={api}
        store={store}
        ownerType="variant"
        ownerId={variant.id}
        title={
          variants.length === 1
            ? t('ofTheVariant')
            : t('ofVariant', { variant: variant.optionValues.join(' / ') })
        }
      />
    </>
  );
}
