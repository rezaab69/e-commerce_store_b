// The collection editor (CAT-004, CAT-005; P2.6.3): a manual collection's products in the
// merchant's order, chosen with the product picker and moved with buttons (UX §10), or an
// automated collection's rules with the number of products they match now.
import { ApiError } from '@sb/api-client';
import {
  COLLECTION_KINDS,
  COLLECTION_PRODUCTS_MAX,
  COLLECTION_RULE_FIELDS,
  COLLECTION_RULES_MATCH,
  COLLECTION_RULES_MAX,
  COLLECTION_SORT_ORDERS,
  Collection as CollectionSchema,
} from '@sb/contracts';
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
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { RichTextEditor } from '@sb/ui/rich-text';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ImageIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { type JSX, useMemo, useState } from 'react';
import { Controller, useFieldArray, useForm, useFormContext, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, Collection, MeStore } from '../api.ts';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { messageKeyOf, problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { useDebounced } from '../lists/use-debounced.ts';
import { MediaPicker } from '../media/media-picker.tsx';
import { can } from '../shell/navigation.ts';
import {
  type CollectionValues,
  emptyCollectionValues,
  RELATIONS,
  requestOfCollection,
  rulesOf,
  valuesOfCollection,
} from './collection-form.ts';
import type { Conventions } from './product-form.ts';
import { ProductPicker } from './product-picker.tsx';
import { useRichTextLabels } from './rich-text-labels.ts';
import { Section } from './section.tsx';

const FORM_ID = 'collection-editor';

interface MemberProduct {
  readonly id: string;
  readonly title: string;
  readonly status: 'active' | 'draft' | 'archived';
}

export interface CollectionEditorProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  /** `null` for a new collection. */
  readonly collection: Collection | null;
  /** A manual collection's products, in order; `null` otherwise. */
  readonly products: readonly MemberProduct[] | null;
  readonly conventions: Pick<Conventions, 'locale' | 'currency'>;
}

/** Collection fields the API reports that the form has under another name. */
function formPathOfCollection(apiPath: string): string | null {
  if (
    ['title', 'handle', 'descriptionHtml', 'sortOrder', 'rulesMatch', 'rules'].includes(apiPath)
  ) {
    return apiPath;
  }
  if (apiPath === 'seo.title') return 'seoTitle';
  if (apiPath === 'seo.description') return 'seoDescription';
  const rule = /^rules\[(?<index>\d+)\]\.(?<field>relation|value)/u.exec(apiPath);
  return rule?.groups === undefined
    ? null
    : `rules.${rule.groups.index ?? ''}.${rule.groups.field ?? ''}`;
}

export function CollectionEditor({
  api,
  store,
  collection,
  products,
  conventions,
}: CollectionEditorProps): JSX.Element {
  const t = useTranslations('admin.collections.editor');
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const describeError = useDescribeError('admin.collections.editor.errors');
  const describeFailure = useDescribeFailure();
  const richTextLabels = useRichTextLabels();
  const editable = can(store, 'collections:write');
  const [version, setVersion] = useState(collection?.version ?? 0);
  const [conflict, setConflict] = useState<Collection | null>(null);
  const [image, setImage] = useState(collection?.image ?? null);
  const initial = useMemo(
    () =>
      collection === null ? emptyCollectionValues() : valuesOfCollection(collection, conventions),
    [collection, conventions],
  );
  const form = useForm<CollectionValues>({ defaultValues: initial });
  const { isDirty } = form.formState;
  const kind = useWatch({ control: form.control, name: 'kind' });

  const save = useMutation({
    mutationFn: async ({
      values,
      expectedVersion,
    }: {
      values: CollectionValues;
      expectedVersion: number;
    }) => {
      const request = requestOfCollection(values, conventions);
      if (!request.ok) throw new Error('The form was checked before saving');
      const params = { storeId: store.id };
      return collection === null
        ? api.createCollection({ params, body: { ...request.body, kind: values.kind } })
        : api.updateCollection({
            params: { ...params, collectionId: collection.id },
            body: request.body,
            expectedVersion,
          });
    },
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      setConflict(null);
      setVersion(saved.version);
      queryClient.setQueryData(['stores', store.id, 'collections', saved.id], saved);
      await queryClient.invalidateQueries({
        queryKey: ['stores', store.id, 'collections', 'list'],
      });
      toast({ title: collection === null ? t('created') : t('saved'), tone: 'success' });
      form.reset(valuesOfCollection(saved, conventions));
      if (collection === null) {
        void navigate({
          // Leaving is what was asked for; the changes were saved or discarded.
          ignoreBlocker: true,
          to: '/stores/$storeId/collections/$collectionId',
          params: { storeId: store.id, collectionId: saved.id },
          replace: true,
        });
      }
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = CollectionSchema.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      if (error instanceof ApiError && error.problem !== null && error.problem.errors.length > 0) {
        const placed = error.problem.errors.flatMap((issue) => {
          const path = formPathOfCollection(issue.path);
          return path === null ? [] : [{ path, issue }];
        });
        placed.forEach(({ path, issue }, index) => {
          form.setError(
            path as never,
            { type: issue.code, message: issue.message, types: { server: true } },
            { shouldFocus: index === 0 },
          );
        });
        if (placed.length === error.problem.errors.length) return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const submit = (expectedVersion: number) =>
    form.handleSubmit((values) => {
      const request = requestOfCollection(values, conventions);
      if (!request.ok) {
        request.issues.forEach(({ path, code }, index) => {
          form.setError(path as never, { type: code }, { shouldFocus: index === 0 });
        });
        return;
      }
      save.mutate({ values, expectedVersion });
    });

  const title = useWatch({ control: form.control, name: 'title' });
  return (
    <div className="flex flex-col gap-6 pb-24">
      <UnsavedChanges when={isDirty && !save.isPending && !save.isSuccess} />
      <PageHeader
        title={collection === null ? t('newTitle') : title.trim() === '' ? collection.title : title}
        back={
          <Link
            to="/stores/$storeId/collections"
            params={{ storeId: store.id }}
            className="inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('back')}
          </Link>
        }
        actions={
          collection === null || !can(store, 'collections:delete') ? null : (
            <DeleteCollection api={api} store={store} collection={{ ...collection, version }} />
          )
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
                  setImage(conflict.image);
                  form.reset(valuesOfCollection(conflict, conventions));
                  setConflict(null);
                }}
              >
                {t('conflictReload')}
              </Button>
              <Button
                onClick={() => {
                  setVersion(conflict.version);
                  void submit(conflict.version)();
                  setConflict(null);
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
        className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]"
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
            {collection === null ? (
              <Section title={t('kindTitle')}>
                <SelectField
                  name="kind"
                  label={t('fields.kind')}
                  description={t(`kindHelp.${kind}`)}
                  options={COLLECTION_KINDS.map((value) => ({ value, label: t(`kinds.${value}`) }))}
                />
              </Section>
            ) : null}
            {kind === 'automated' ? (
              <RulesSection api={api} storeId={store.id} conventions={conventions} />
            ) : null}
            <Section title={t('seoTitle')} description={t('seoDescription')}>
              <TextField name="seoTitle" label={t('fields.seoTitle')} autoComplete="off" />
              <TextareaField name="seoDescription" label={t('fields.seoDescription')} rows={3} />
              <TextField
                name="handle"
                label={t('fields.handle')}
                description={t('handleHelp')}
                autoComplete="off"
                dir="auto"
              />
            </Section>
          </div>
          <div className="flex flex-col gap-6">
            <Section title={t('visibility')}>
              <CheckboxField
                name="published"
                label={t('fields.published')}
                description={t('publishedHelp')}
              />
            </Section>
            <Section title={t('order')}>
              <SelectField
                name="sortOrder"
                label={t('fields.sortOrder')}
                options={COLLECTION_SORT_ORDERS.filter(
                  (value) => kind === 'manual' || value !== 'manual',
                ).map((value) => ({ value, label: t(`sortOrders.${messageKeyOf(value)}`) }))}
              />
            </Section>
            <ImageSection
              api={api}
              store={store}
              image={image}
              editable={editable}
              onImage={setImage}
            />
          </div>
        </fieldset>
      </Form>
      {collection !== null && collection.kind === 'manual' && products !== null ? (
        <ManualProducts
          api={api}
          store={store}
          collectionId={collection.id}
          products={products}
          version={version}
          onSaved={(saved) => {
            setVersion(saved);
          }}
          editable={editable}
        />
      ) : null}
      {collection === null && kind === 'manual' ? (
        <p className="text-sm text-fg-muted">{t('productsAfterCreate')}</p>
      ) : null}
      {editable ? (
        <SaveBar
          visible={isDirty || collection === null}
          message={collection === null ? t('unsavedNew') : t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={collection === null ? t('create') : t('save')}
          onDiscard={() => {
            form.reset(initial);
            setImage(collection?.image ?? null);
            if (collection === null) {
              void navigate({
                to: '/stores/$storeId/collections',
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

/** The rules, and how many products they match now (P2.6.3 "live match count"). */
function RulesSection({
  api,
  storeId,
  conventions,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly conventions: Pick<Conventions, 'locale' | 'currency'>;
}): JSX.Element {
  const t = useTranslations('admin.collections.editor');
  const form = useFormContext<CollectionValues>();
  const rules = useFieldArray({ control: form.control, name: 'rules' });
  const [values, rulesMatch] = useWatch({ control: form.control, name: ['rules', 'rulesMatch'] });
  const read = rulesOf(values, conventions);
  const json = read.ok && read.rules.length > 0 ? JSON.stringify(read.rules) : null;
  const debounced = useDebounced(json === null ? null : `${rulesMatch}:${json}`);
  const count = useQuery({
    queryKey: ['stores', storeId, 'collections', 'rule-matches', debounced] as const,
    queryFn: ({ signal }) => {
      const [match, ...rest] = (debounced ?? '').split(':');
      return api.previewCollectionRules(
        {
          params: { storeId },
          query: { rules: rest.join(':'), rulesMatch: match === 'any' ? 'any' : 'all' },
        },
        { signal },
      );
    },
    enabled: debounced !== null,
    placeholderData: (previous) => previous,
  });

  return (
    <Section title={t('rulesTitle')} description={t('rulesDescription')}>
      <SelectField
        name="rulesMatch"
        label={t('fields.rulesMatch')}
        options={COLLECTION_RULES_MATCH.map((value) => ({
          value,
          label: t(`rulesMatches.${value}`),
        }))}
        className="max-w-xs"
      />
      <ol className="flex flex-col gap-3">
        {rules.fields.map((field, index) => (
          <RuleRow
            key={field.id}
            index={index}
            onRemove={
              rules.fields.length > 1
                ? () => {
                    rules.remove(index);
                  }
                : null
            }
          />
        ))}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {rules.fields.length < COLLECTION_RULES_MAX ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              rules.append({ field: 'tag', relation: 'equals', value: '' });
            }}
          >
            <PlusIcon aria-hidden />
            {t('addRule')}
          </Button>
        ) : (
          <span />
        )}
        <p role="status" className="text-sm text-fg-muted">
          {json === null
            ? t('matchesIncomplete')
            : count.isError
              ? t('matchesUnknown')
              : count.data === undefined || debounced === null
                ? t('matchesCounting')
                : t('matches', { count: count.data.count })}
        </p>
      </div>
    </Section>
  );
}

function RuleRow({
  index,
  onRemove,
}: {
  readonly index: number;
  readonly onRemove: (() => void) | null;
}): JSX.Element {
  const t = useTranslations('admin.collections.editor');
  const form = useFormContext<CollectionValues>();
  const field = useWatch({ control: form.control, name: `rules.${index}.field` });
  const position = index + 1;
  return (
    <li className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[10rem_12rem_minmax(0,1fr)_auto] sm:items-start">
      <SelectField
        name={`rules.${String(index)}.field`}
        label={t('ruleField', { position })}
        options={COLLECTION_RULE_FIELDS.map((value) => ({
          value,
          label: t(`ruleFields.${value}`),
        }))}
      />
      <SelectField
        name={`rules.${String(index)}.relation`}
        label={t('ruleRelation', { position })}
        options={RELATIONS[field].map((value) => ({
          value,
          label: t(`relations.${messageKeyOf(value)}`),
        }))}
      />
      <TextField
        name={`rules.${String(index)}.value`}
        label={t('ruleValue', { position })}
        autoComplete="off"
        {...(field === 'price' ? { inputMode: 'decimal' as const } : {})}
        {...(field === 'stock' ? { inputMode: 'numeric' as const } : {})}
      />
      {onRemove === null ? null : (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="sm:mt-6"
          aria-label={t('removeRule', { position })}
          onClick={onRemove}
        >
          <Trash2Icon aria-hidden />
        </Button>
      )}
    </li>
  );
}

function ImageSection({
  api,
  store,
  image,
  editable,
  onImage,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly image: Collection['image'];
  readonly editable: boolean;
  readonly onImage: (image: Collection['image']) => void;
}): JSX.Element {
  const t = useTranslations('admin.collections.editor');
  const form = useFormContext<CollectionValues>();
  const [picking, setPicking] = useState(false);
  const choose = (next: Collection['image']) => {
    onImage(next);
    form.setValue('imageId', next?.id ?? null, { shouldDirty: true });
  };
  return (
    <Section title={t('image')}>
      <span className="flex aspect-video items-center justify-center overflow-hidden rounded-md border border-border bg-surface-sunken">
        {image?.image ? (
          <img
            src={image.image.thumbnailUrl}
            alt={image.alt ?? ''}
            width={320}
            height={180}
            className="size-full object-cover"
          />
        ) : (
          <ImageIcon aria-hidden className="size-6 text-fg-muted" />
        )}
      </span>
      {editable && can(store, 'media:read') ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setPicking(true);
            }}
          >
            {image === null ? t('chooseImage') : t('replaceImage')}
          </Button>
          {image === null ? null : (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                choose(null);
              }}
            >
              {t('removeImage')}
            </Button>
          )}
        </div>
      ) : null}
      <MediaPicker
        api={api}
        storeId={store.id}
        open={picking}
        onOpenChange={setPicking}
        multiple={false}
        title={t('chooseImage')}
        confirmLabel={() => t('useImage')}
        initialSelected={image === null ? [] : [image.id]}
        canUpload={can(store, 'media:write')}
        onConfirm={([id], known) => {
          if (id === undefined) {
            choose(null);
            return;
          }
          // The image shown now may not be on the pages the picker loaded.
          if (id === image?.id) return;
          const chosen = known.get(id);
          if (chosen === undefined) return;
          choose({
            id: chosen.id,
            alt: chosen.alt,
            width: chosen.width,
            height: chosen.height,
            image: chosen.image,
          });
        }}
      />
    </Section>
  );
}

/** A manual collection's products in order, saved on their own (`setCollectionProducts`). */
function ManualProducts({
  api,
  store,
  collectionId,
  products,
  version,
  onSaved,
  editable,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly collectionId: string;
  readonly products: readonly MemberProduct[];
  readonly version: number;
  readonly onSaved: (version: number) => void;
  readonly editable: boolean;
}): JSX.Element {
  const t = useTranslations('admin.collections.editor.products');
  const tProducts = useTranslations('admin.products');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [saved, setSaved] = useState(products);
  const [list, setList] = useState(products);
  const [picking, setPicking] = useState(false);
  const changed =
    JSON.stringify(list.map(({ id }) => id)) !== JSON.stringify(saved.map(({ id }) => id));
  const save = useMutation({
    mutationFn: () =>
      api.setCollectionProducts({
        params: { storeId: store.id, collectionId },
        body: { productIds: list.map(({ id }) => id) },
        expectedVersion: version,
      }),
    meta: { failures: 'local' },
    onSuccess: async (collection) => {
      setSaved(list);
      onSaved(collection.version);
      queryClient.setQueryData(['stores', store.id, 'collections', collectionId], collection);
      await queryClient.invalidateQueries({
        queryKey: ['stores', store.id, 'collections', 'list'],
      });
      toast({ title: t('saved'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const move = (index: number, by: -1 | 1) => {
    const next = [...list];
    const [item] = next.splice(index, 1);
    if (item === undefined) return;
    next.splice(index + by, 0, item);
    setList(next);
  };
  return (
    <Section
      title={t('title', { count: list.length })}
      description={t('description')}
      actions={
        editable ? (
          <div className="flex flex-wrap gap-2">
            {list.length < COLLECTION_PRODUCTS_MAX && can(store, 'products:read') ? (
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
            ) : null}
            {changed ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setList(saved);
                  }}
                >
                  {t('discard')}
                </Button>
                <Button
                  type="button"
                  disabled={save.isPending}
                  onClick={() => {
                    save.mutate();
                  }}
                >
                  {t('save')}
                </Button>
              </>
            ) : null}
          </div>
        ) : null
      }
    >
      {list.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <ol className="flex flex-col divide-y divide-border rounded-md border border-border">
          {list.map((product, index) => (
            <li key={product.id} className="flex items-center gap-3 px-3 py-2">
              <span className="w-8 text-sm text-fg-muted tabular-nums">{index + 1}</span>
              <Link
                to="/stores/$storeId/products/$productId"
                params={{ storeId: store.id, productId: product.id }}
                className="min-w-0 flex-1 truncate font-medium hover:underline"
              >
                {product.title}
              </Link>
              {product.status === 'active' ? null : (
                <Badge tone="neutral">{tProducts(`statuses.${product.status}`)}</Badge>
              )}
              {editable ? (
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('moveEarlier', { title: product.title })}
                    disabled={index === 0}
                    onClick={() => {
                      move(index, -1);
                    }}
                  >
                    <ArrowUpIcon aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('moveLater', { title: product.title })}
                    disabled={index === list.length - 1}
                    onClick={() => {
                      move(index, 1);
                    }}
                  >
                    <ArrowDownIcon aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('remove', { title: product.title })}
                    onClick={() => {
                      setList(list.filter(({ id }) => id !== product.id));
                    }}
                  >
                    <XIcon aria-hidden />
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      <ProductPicker
        api={api}
        storeId={store.id}
        open={picking}
        onOpenChange={setPicking}
        title={t('pickerTitle')}
        chosen={new Set(list.map(({ id }) => id))}
        onConfirm={(added) => {
          setList([...list, ...added.map(({ id, title, status }) => ({ id, title, status }))]);
        }}
      />
    </Section>
  );
}

function DeleteCollection({
  api,
  store,
  collection,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly collection: Collection;
}): JSX.Element {
  const t = useTranslations('admin.collections.editor');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () =>
      api.deleteCollection({
        params: { storeId: store.id, collectionId: collection.id },
        expectedVersion: collection.version,
      }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setOpen(false);
      toast({ title: t('deleted', { title: collection.title }), tone: 'success' });
      await queryClient.invalidateQueries({
        queryKey: ['stores', store.id, 'collections', 'list'],
      });
      void navigate({
        to: '/stores/$storeId/collections',
        params: { storeId: store.id },
        ignoreBlocker: true,
      });
    },
    onError: (error) => {
      setOpen(false);
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(true);
        }}
      >
        <Trash2Icon aria-hidden />
        {t('delete')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('deleteTitle', { title: collection.title })}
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
    </>
  );
}
