import { PRODUCT_STATUSES, PRODUCT_TEXT_MAX_LENGTH } from '@sb/contracts';
import {
  Banner,
  Button,
  Input,
  LoadingState,
  NativeSelect,
  Page,
  PageHeader,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { type Product, productQuery } from '../../../../../api.ts';
import {
  type CellError,
  cellOf,
  PRODUCT_FIELDS,
  productText,
  type Typed,
  updateOf,
  VARIANT_FIELDS,
  variantText,
} from '../../../../../catalog/edit-table.ts';
import { UnsavedChanges } from '../../../../../components/unsaved-changes.tsx';
import { useDescribeFailure } from '../../../../../errors.ts';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { runBulk } from '../../../../../lists/pages.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useMoneyConventions } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';
import { AmountInput } from '../../../../../components/amount-field.tsx';

/** As many as a page of the list has. */
const PRODUCTS_MAX = 25;

const tableSearch = z.object({
  ids: z.array(z.string().max(64)).max(PRODUCTS_MAX).catch([]),
});

/** Chosen products and their variants in one table, to change cell by cell (P8.7.5). */
export const Route = createFileRoute('/_app/stores/$storeId/products/table')({
  validateSearch: tableSearch,
  component: ProductTablePage,
});

function ProductTablePage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="products:write">
      <EditTable />
    </RequirePermission>
  );
}

function EditTable(): JSX.Element {
  const t = useTranslations('admin.products.table');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { ids } = Route.useSearch();
  const conventions = useMoneyConventions();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const products = useQueries({
    queries: ids.map((id) => productQuery(api, store.id, id)),
  });
  const [typed, setTyped] = useState<Typed>({});
  const [errors, setErrors] = useState<Readonly<Record<string, CellError>>>({});
  const [failures, setFailures] = useState<Readonly<Record<string, string>>>({});
  const [saving, setSaving] = useState(false);
  const loaded = products.flatMap(({ data }) => (data === undefined ? [] : [data]));
  const updates =
    conventions === null
      ? []
      : loaded.map((product) => ({ product, update: updateOf(product, typed, conventions) }));
  const changed = updates.filter(({ update }) => update.kind !== 'unchanged').length;

  const save = async () => {
    const wrong = updates.flatMap(({ update }) => (update.kind === 'wrong' ? [update.errors] : []));
    setErrors(Object.assign({}, ...wrong) as Record<string, CellError>);
    if (wrong.length > 0) return;
    setSaving(true);
    const outcome = await runBulk(
      updates.flatMap(({ product, update }) =>
        update.kind === 'changed' ? [{ product, body: update.body }] : [],
      ),
      async ({ product, body }) => {
        const saved = await api.updateProduct({
          params: { storeId: store.id, productId: product.id },
          body,
          expectedVersion: product.version,
        });
        queryClient.setQueryData(productQuery(api, store.id, product.id).queryKey, saved);
      },
    );
    setSaving(false);
    // What was saved is what the products say now; what was not stays as it was typed.
    const saved = new Set(
      outcome.succeeded.flatMap(({ product }) => [
        product.id,
        ...product.variants.map(({ id }) => id),
      ]),
    );
    setTyped((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([cell]) => !saved.has(cell.slice(0, cell.indexOf('.')))),
      ),
    );
    setFailures(
      Object.fromEntries(
        outcome.failed.map(({ item, error }) => [item.product.id, describeFailure(error)]),
      ),
    );
    await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'products'] });
    toast(
      outcome.failed.length === 0
        ? { title: t('saved', { count: outcome.succeeded.length }), tone: 'success' }
        : { title: t('partlySaved', { count: outcome.failed.length }), tone: 'danger' },
    );
  };

  const failed = products.find(({ isError }) => isError);
  return (
    <Page>
      <PageHeader
        title={t('title')}
        description={t('description')}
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
          <Button disabled={changed === 0 || saving} aria-busy={saving} onClick={() => void save()}>
            {t('save', { count: changed })}
          </Button>
        }
      />
      <UnsavedChanges when={changed > 0 && !saving} />
      {ids.length === 0 ? <Banner title={t('nothingChosen')} /> : null}
      {failed === undefined ? null : (
        <ListFailed error={failed.error} retry={() => void failed.refetch()} />
      )}
      {conventions === null || products.some(({ isPending }) => isPending) ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : loaded.length === 0 ? null : (
        <div className="surface-card overflow-x-auto">
          <table className="w-full min-w-4xl text-sm">
            <caption className="sr-only">{t('title')}</caption>
            <thead className="bg-canvas text-start text-xs text-fg-muted">
              <tr>
                {[...PRODUCT_FIELDS, ...VARIANT_FIELDS].map((field) => (
                  <th
                    key={field}
                    scope="col"
                    className="h-10 px-3 text-start font-medium whitespace-nowrap"
                  >
                    {t(`fields.${field}`)}
                  </th>
                ))}
              </tr>
            </thead>
            {loaded.map((product) => (
              <ProductRows
                key={product.id}
                product={product}
                typed={typed}
                errors={errors}
                failure={failures[product.id]}
                conventions={conventions}
                disabled={saving}
                onType={(cell, text) => {
                  setTyped((current) => ({ ...current, [cell]: text }));
                }}
              />
            ))}
          </table>
        </div>
      )}
    </Page>
  );
}

function ProductRows({
  product,
  typed,
  errors,
  failure,
  conventions,
  disabled,
  onType,
}: {
  readonly product: Product;
  readonly typed: Typed;
  readonly errors: Readonly<Record<string, CellError>>;
  /** Why the product was not saved. */
  readonly failure: string | undefined;
  readonly conventions: NonNullable<ReturnType<typeof useMoneyConventions>>;
  readonly disabled: boolean;
  readonly onType: (cell: string, text: string) => void;
}): JSX.Element {
  const t = useTranslations('admin.products.table');
  const tStatuses = useTranslations('admin.products.statuses');
  const isSingle = product.variants.length === 1;
  const cell = (id: string, field: Parameters<typeof cellOf>[1], before: string, of: string) => {
    const name = cellOf(id, field);
    const error = errors[name];
    const label = t('cell', { field: t(`fields.${field}`), of });
    const Field = field === 'price' || field === 'compareAtPrice' ? AmountInput : Input;
    return (
      <>
        <Field
          aria-label={label}
          aria-invalid={error !== undefined}
          aria-describedby={error === undefined ? undefined : `${name}-error`}
          value={typed[name] ?? before}
          maxLength={PRODUCT_TEXT_MAX_LENGTH}
          disabled={disabled}
          onChange={(event) => {
            onType(name, event.target.value);
          }}
        />
        {error === undefined ? null : (
          <p id={`${name}-error`} className="mt-1 text-danger">
            {t(`errors.${error === 'required' ? 'required' : 'invalidAmount'}`)}
          </p>
        )}
      </>
    );
  };
  const variantCells = (variant: Product['variants'][number], of: string) =>
    VARIANT_FIELDS.map((field) => (
      <td key={field} className="px-3 py-2 align-top">
        {cell(variant.id, field, variantText(variant, field, conventions), of)}
      </td>
    ));
  const [first] = product.variants;
  return (
    <tbody className="border-t border-border">
      <tr>
        {PRODUCT_FIELDS.map((field) => (
          <td key={field} className="px-3 py-2 align-top">
            {field === 'status' ? (
              <NativeSelect
                aria-label={t('cell', { field: t('fields.status'), of: product.title })}
                className="w-32"
                value={typed[cellOf(product.id, field)] ?? product.status}
                disabled={disabled}
                onChange={(event) => {
                  onType(cellOf(product.id, field), event.target.value);
                }}
              >
                {PRODUCT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {tStatuses(status)}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              cell(product.id, field, productText(product, field), product.title)
            )}
          </td>
        ))}
        {isSingle && first !== undefined ? (
          variantCells(first, product.title)
        ) : (
          <td colSpan={VARIANT_FIELDS.length} />
        )}
      </tr>
      {isSingle
        ? null
        : product.variants.map((variant) => (
            <tr key={variant.id}>
              <th
                scope="row"
                colSpan={PRODUCT_FIELDS.length}
                className="p-2 ps-6 text-start font-normal text-fg-muted"
              >
                {variant.title}
              </th>
              {variantCells(variant, `${product.title}, ${variant.title}`)}
            </tr>
          ))}
      {failure === undefined ? null : (
        <tr>
          <td colSpan={PRODUCT_FIELDS.length + VARIANT_FIELDS.length} className="p-2">
            <p role="alert" className="text-danger">
              {t('notSaved', { reason: failure })}
            </p>
          </td>
        </tr>
      )}
    </tbody>
  );
}
