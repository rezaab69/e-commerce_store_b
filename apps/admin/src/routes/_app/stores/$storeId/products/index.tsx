import { PRODUCT_STATUSES, SEARCH_MAX_LENGTH } from '@sb/contracts';
import { money } from '@sb/core';
import {
  Badge,
  type BadgeTone,
  BulkActionBar,
  Button,
  ConfirmDialog,
  DataTable,
  dataTableColumns,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenuItem,
  EmptyState,
  Input,
  Label,
  LoadingState,
  Page,
  PageHeader,
  Pagination,
  type RowSelectionState,
  RowTitle,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ImageIcon, PackageIcon, SearchXIcon, SlidersHorizontalIcon } from 'lucide-react';
import { type JSX, useId, useMemo, useState } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { type AdminApi, type ProductSummary, productsQuery } from '../../../../../api.ts';
import { ExportDialog } from '../../../../../bulk/export-dialog.tsx';
import { EditProductsDialog } from '../../../../../bulk/edit-dialog.tsx';
import { ImportWizard } from '../../../../../bulk/import-wizard.tsx';
import { messageKeyOf, sortKeyOf, useDescribeFailure } from '../../../../../errors.ts';
import {
  type ActiveFilter,
  ChoiceFilter,
  FilterChips,
  SearchBox,
} from '../../../../../lists/filters.tsx';
import { SavedViews } from '../../../../../lists/saved-views.tsx';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
  runBulk,
} from '../../../../../lists/pages.ts';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import {
  useStoreCurrency,
  useStoreFormatters,
} from '../../../../../stores/use-store-formatters.ts';
import { LimitNotice } from '../../../../../plan/usage.tsx';
import { useCurrentStore } from '../route.tsx';
import { MoreActions } from '../../../../../lists/more-actions.tsx';
import { groupedAmountInputOf } from '@sb/i18n';

const SORTS = ['-updatedAt', 'updatedAt', '-createdAt', 'createdAt', 'title', '-title'] as const;
const STOCKS = ['in_stock', 'out_of_stock'] as const;
const FILTERS = ['q', 'status', 'stock', 'vendor', 'productType', 'tag'] as const;
const Text = z.string().trim().min(1).max(255).optional().catch(undefined);

/** The list's view, in the URL: search, filters, sort and page (UX §5 "List page"). */
const productSearch = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_LENGTH).optional().catch(undefined),
  status: z.enum(PRODUCT_STATUSES).optional().catch(undefined),
  stock: z.enum(STOCKS).optional().catch(undefined),
  vendor: Text,
  productType: Text,
  tag: Text,
  sort: z.enum(SORTS).optional().catch(undefined),
  ...cursorSearchFields,
});

type ProductSearch = z.output<typeof productSearch>;

/** The product list (CAT-006, P2.6.1). */
export const Route = createFileRoute('/_app/stores/$storeId/products/')({
  validateSearch: productSearch,
  component: ProductsPage,
});

const PAGE_SIZE = 25;

const STATUS_TONES: Readonly<Record<(typeof PRODUCT_STATUSES)[number], BadgeTone>> = {
  active: 'success',
  draft: 'neutral',
  archived: 'warning',
};

function ProductsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="products:read">
      <Products />
    </RequirePermission>
  );
}

function Products(): JSX.Element {
  const t = useTranslations('admin.products');
  const tLists = useTranslations('admin.lists');
  const tBulk = useTranslations('admin.bulk');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [selected, setSelected] = useState<RowSelectionState>({});
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [editing, setEditing] = useState<'view' | 'chosen' | null>(null);

  const query = {
    limit: PAGE_SIZE,
    sort: search.sort,
    expand: undefined,
    ...(search.q === undefined ? {} : { q: search.q }),
    ...(search.status === undefined ? {} : { status: search.status }),
    ...(search.stock === undefined ? {} : { stock: search.stock }),
    ...(search.vendor === undefined ? {} : { vendor: search.vendor }),
    ...(search.productType === undefined ? {} : { productType: search.productType }),
    ...(search.tag === undefined ? {} : { tag: search.tag }),
    ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
  };
  const products = useQuery(productsQuery(api, store.id, query));

  /** A new view of the list starts at its first page, with nothing selected. */
  const filter = (change: Partial<ProductSearch>) => {
    setSelected({});
    void navigate({ search: (current) => firstPage({ ...current, ...change }) });
  };
  const filters = {
    q: search.q,
    status: search.status,
    stock: search.stock,
    vendor: search.vendor,
    productType: search.productType,
    tag: search.tag,
  };
  const filtered = FILTERS.some((key) => search[key] !== undefined);
  const editable = can(store, 'products:write');
  // Nothing to export or to change: the store has no product, not only this view of it.
  const isEmpty = !filtered && search.cursor === undefined && products.data?.data.length === 0;

  const statusLabel = (status: (typeof PRODUCT_STATUSES)[number]) => t(`statuses.${status}`);
  const active: ActiveFilter[] = [
    ...(search.status === undefined
      ? []
      : [
          {
            key: 'status',
            label: t('chips.status', { status: statusLabel(search.status) }),
            onRemove: () => {
              filter({ status: undefined });
            },
          },
        ]),
    ...(search.stock === undefined
      ? []
      : [
          {
            key: 'stock',
            label: t(`stocks.${messageKeyOf(search.stock)}`),
            onRemove: () => {
              filter({ stock: undefined });
            },
          },
        ]),
    ...(['vendor', 'productType', 'tag'] as const).flatMap((key) => {
      const value = search[key];
      return value === undefined
        ? []
        : [
            {
              key,
              label: t(`chips.${key}`, { value }),
              onRemove: () => {
                filter({ [key]: undefined });
              },
            },
          ];
    }),
  ];

  const selectedProducts = (products.data?.data ?? []).filter(({ id }) => selected[id] === true);

  return (
    <Page>
      <PageHeader
        title={t('title')}
        actions={
          <>
            <MoreActions>
              <DropdownMenuItem
                disabled={isEmpty}
                onSelect={() => {
                  setExporting(true);
                }}
              >
                {tBulk('exportProducts')}
              </DropdownMenuItem>
              {editable ? (
                <>
                  <DropdownMenuItem
                    onSelect={() => {
                      setImporting(true);
                    }}
                  >
                    {tBulk('importProducts')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={isEmpty}
                    onSelect={() => {
                      setEditing('view');
                    }}
                  >
                    {t('changeAll')}
                  </DropdownMenuItem>
                </>
              ) : null}
            </MoreActions>
            {editable ? (
              <Button asChild>
                <Link to="/stores/$storeId/products/new" params={{ storeId: store.id }}>
                  {t('add')}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />
      <LimitNotice api={api} store={store} entitlement="products.max" />
      <ImportWizard
        store={store}
        kind="product_import"
        open={importing}
        onOpenChange={setImporting}
      />
      <ExportDialog
        store={store}
        kind="product_export"
        filters={filters}
        open={exporting}
        onOpenChange={setExporting}
      />
      {editing === null ? null : (
        <EditProductsDialog
          store={store}
          products={
            editing === 'view' ? { filters } : { ids: selectedProducts.map(({ id }) => id) }
          }
          count={editing === 'view' ? null : selectedProducts.length}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <search className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox
            label={t('search')}
            value={search.q ?? ''}
            onSearch={(q) => {
              filter({ q: q === '' ? undefined : q });
            }}
          />
          <ChoiceFilter
            label={t('status')}
            value={search.status}
            anyLabel={t('anyStatus')}
            options={PRODUCT_STATUSES.map((status) => ({
              value: status,
              label: statusLabel(status),
            }))}
            onChange={(status) => {
              filter({ status });
            }}
          />
          <ChoiceFilter
            label={t('stock')}
            value={search.stock}
            anyLabel={t('anyStock')}
            options={STOCKS.map((stock) => ({
              value: stock,
              label: t(`stocks.${messageKeyOf(stock)}`),
            }))}
            onChange={(stock) => {
              filter({ stock });
            }}
          />
          <ChoiceFilter
            label={t('sort')}
            value={search.sort ?? '-updatedAt'}
            options={SORTS.map((sort) => ({ value: sort, label: t(`sorts.${sortKeyOf(sort)}`) }))}
            onChange={(sort) => {
              filter({ sort: sort === '-updatedAt' ? undefined : sort });
            }}
          />
          <MoreFilters
            search={search}
            onApply={(change) => {
              filter(change);
            }}
          />
        </div>
        <FilterChips filters={active} />
        <SavedViews
          api={api}
          store={store}
          list="products"
          search={search}
          onOpen={(query) => {
            setSelected({});
            void navigate({ search: productSearch.parse(query) });
          }}
        />
      </search>
      {selectedProducts.length === 0 ? null : (
        <BulkActions
          api={api}
          products={selectedProducts}
          onEdit={() => {
            setEditing('chosen');
          }}
          onDone={(failed) => {
            setSelected(Object.fromEntries(failed.map((id) => [id, true])));
          }}
          onClear={() => {
            setSelected({});
          }}
        />
      )}
      {products.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : products.isError ? (
        <ListFailed error={products.error} retry={() => void products.refetch()} />
      ) : products.data.data.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchXIcon aria-hidden />}
            title={t('noMatchTitle')}
            description={t('noMatchDescription')}
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setSelected({});
                  void navigate({ search: {} });
                }}
              >
                {tLists('clearFilters')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<PackageIcon aria-hidden />}
            title={t('emptyTitle')}
            description={t('emptyDescription')}
            action={
              can(store, 'products:write') ? (
                <Button asChild>
                  <Link to="/stores/$storeId/products/new" params={{ storeId: store.id }}>
                    {t('add')}
                  </Link>
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ProductTable products={products.data.data} selected={selected} onSelect={setSelected} />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={products.data.page.nextCursor !== null}
            onPrevious={() => {
              setSelected({});
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = products.data.page.nextCursor;
              if (cursor === null) return;
              setSelected({});
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
    </Page>
  );
}

const columns = dataTableColumns<ProductSummary>();

function ProductTable({
  products,
  selected,
  onSelect,
}: {
  readonly products: readonly ProductSummary[];
  readonly selected: RowSelectionState;
  readonly onSelect: (selected: RowSelectionState) => void;
}): JSX.Element {
  const t = useTranslations('admin.products');
  const store = useCurrentStore();
  const formatters = useStoreFormatters();
  const navigate = useNavigate();
  const currency = useStoreCurrency();
  const definitions = useMemo(
    () => [
      columns.accessor('title', {
        header: t('columns.product'),
        cell: ({ row }) => (
          <RowTitle
            media={
              <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-sunken">
                {row.original.featuredMedia?.image ? (
                  <img
                    src={row.original.featuredMedia.image.thumbnailUrl}
                    alt=""
                    width={40}
                    height={40}
                    className="size-full object-cover"
                  />
                ) : (
                  <ImageIcon aria-hidden className="size-4 text-fg-muted" />
                )}
              </span>
            }
          >
            <Link
              to="/stores/$storeId/products/$productId"
              params={{ storeId: store.id, productId: row.original.id }}
              className="font-medium hover:underline"
            >
              {row.original.title}
            </Link>
          </RowTitle>
        ),
      }),
      columns.accessor('status', {
        header: t('columns.status'),
        cell: ({ getValue }) => (
          <Badge tone={STATUS_TONES[getValue()]}>{t(`statuses.${getValue()}`)}</Badge>
        ),
      }),
      columns.accessor('variantCount', {
        header: t('columns.variants'),
        cell: ({ getValue }) => formatters.number(getValue()),
      }),
      columns.accessor('priceRange', {
        header: t('columns.price'),
        cell: ({ getValue }) => {
          if (currency === null) return null;
          const { min, max } = getValue();
          const high = formatters.money(money(max.amount, currency));
          // The unit follows the numbers, and says it once for both.
          return min.amount === max.amount
            ? high
            : t('priceRange', {
                min: groupedAmountInputOf(min.amount, currency, formatters.locale),
                max: high,
              });
        },
      }),
      columns.accessor('vendor', {
        header: t('columns.vendor'),
        cell: ({ getValue }) => getValue() ?? '',
      }),
      columns.accessor('updatedAt', {
        header: t('columns.updated'),
        cell: ({ getValue }) => (
          <span className="whitespace-nowrap">{formatters.date(new Date(getValue()))}</span>
        ),
      }),
    ],
    [t, store.id, formatters, currency],
  );
  return (
    <DataTable
      data={products}
      columns={definitions}
      getRowId={({ id }) => id}
      card={{ inline: ['priceRange', 'status'], hidden: ['variantCount', 'vendor', 'updatedAt'] }}
      endColumns={['variantCount', 'priceRange']}
      caption={t('title')}
      {...(can(store, 'products:write')
        ? {
            selection: {
              selected,
              onChange: onSelect,
              rowLabel: (product: ProductSummary) => t('selectProduct', { title: product.title }),
              pageLabel: t('selectPage'),
            },
          }
        : {})}
      onOpenRow={(product) => {
        void navigate({
          to: '/stores/$storeId/products/$productId',
          params: { storeId: store.id, productId: product.id },
        });
      }}
    />
  );
}

function MoreFilters({
  search,
  onApply,
}: {
  readonly search: ProductSearch;
  readonly onApply: (change: Partial<ProductSearch>) => void;
}): JSX.Element {
  const t = useTranslations('admin.products');
  const tLists = useTranslations('admin.lists');
  const tDialog = useTranslations('ui.dialog');
  const [open, setOpen] = useState(false);
  const vendorId = useId();
  const productTypeId = useId();
  const tagId = useId();
  const ids = { vendor: vendorId, productType: productTypeId, tag: tagId };
  const [values, setValues] = useState({ vendor: '', productType: '', tag: '' });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setValues({
            vendor: search.vendor ?? '',
            productType: search.productType ?? '',
            tag: search.tag ?? '',
          });
        }
      }}
    >
      <Button
        variant="secondary"
        onClick={() => {
          setValues({
            vendor: search.vendor ?? '',
            productType: search.productType ?? '',
            tag: search.tag ?? '',
          });
          setOpen(true);
        }}
      >
        <SlidersHorizontalIcon aria-hidden />
        {tLists('moreFilters')}
      </Button>
      <DialogContent closeLabel={tDialog('close')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const clean = (value: string) => (value.trim() === '' ? undefined : value.trim());
            onApply({
              vendor: clean(values.vendor),
              productType: clean(values.productType),
              tag: clean(values.tag),
            });
            setOpen(false);
          }}
        >
          <DialogHeader>
            <DialogTitle>{tLists('moreFilters')}</DialogTitle>
          </DialogHeader>
          {(['vendor', 'productType', 'tag'] as const).map((key) => (
            <div key={key} className="flex flex-col gap-1.5">
              <Label htmlFor={ids[key]}>{t(`filters.${key}`)}</Label>
              <Input
                id={ids[key]}
                value={values[key]}
                maxLength={255}
                onChange={(event) => {
                  setValues((current) => ({ ...current, [key]: event.target.value }));
                }}
              />
            </div>
          ))}
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setOpen(false);
              }}
            >
              {tLists('cancel')}
            </Button>
            <Button type="submit">{tLists('applyFilters')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type BulkAction = 'active' | 'draft' | 'archived' | 'delete';

/**
 * Bulk actions on the selected products (P2.6.1): one request per product, a few at a time, each
 * at the version the list read. Those that fail stay selected, and the toast says how many.
 */
function BulkActions({
  api,
  products,
  onEdit,
  onDone,
  onClear,
}: {
  readonly api: AdminApi;
  readonly products: readonly ProductSummary[];
  /** The same change to all of them. */
  readonly onEdit: () => void;
  readonly onDone: (failed: readonly string[]) => void;
  readonly onClear: () => void;
}): JSX.Element {
  const t = useTranslations('admin.products.bulk');
  const tLists = useTranslations('admin.lists');
  const tDialog = useTranslations('ui.dialog');
  const store = useCurrentStore();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const [running, setRunning] = useState<{ done: number; total: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const run = async (action: BulkAction) => {
    setRunning({ done: 0, total: products.length });
    const outcome = await runBulk(
      products,
      (product) =>
        action === 'delete'
          ? api.deleteProduct({
              params: { storeId: store.id, productId: product.id },
              expectedVersion: product.version,
            })
          : api.updateProduct({
              params: { storeId: store.id, productId: product.id },
              body: { status: action },
              expectedVersion: product.version,
            }),
      {
        onProgress: (done, total) => {
          setRunning({ done, total });
        },
      },
    );
    setRunning(null);
    setConfirmDelete(false);
    await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'products'] });
    const [firstFailure] = outcome.failed;
    if (firstFailure === undefined) {
      toast({ title: t(`done.${action}`, { count: outcome.succeeded.length }), tone: 'success' });
    } else {
      toast({
        title: t('partlyDone', {
          done: outcome.succeeded.length,
          failed: outcome.failed.length,
        }),
        description: describeFailure(firstFailure.error),
        tone: 'danger',
      });
    }
    onDone(outcome.failed.map(({ item }) => item.id));
  };

  const busy = running !== null;
  return (
    <>
      <BulkActionBar
        summary={
          running === null
            ? tLists('selected', { count: products.length })
            : t('progress', { done: running.done, total: running.total })
        }
        clearLabel={tLists('clearSelection')}
        onClear={onClear}
      >
        <Button asChild variant="secondary" size="sm">
          <Link
            to="/stores/$storeId/products/table"
            params={{ storeId: store.id }}
            search={{ ids: products.map(({ id }) => id) }}
          >
            {t('table')}
          </Link>
        </Button>
        <Button variant="secondary" size="sm" disabled={busy} onClick={onEdit}>
          {t('change')}
        </Button>
        {(['active', 'draft', 'archived'] as const).map((status) => (
          <Button
            key={status}
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void run(status)}
          >
            {t(`set.${status}`)}
          </Button>
        ))}
        {can(store, 'products:delete') ? (
          <Button
            variant="danger"
            size="sm"
            disabled={busy}
            onClick={() => {
              setConfirmDelete(true);
            }}
          >
            {t('delete')}
          </Button>
        ) : null}
      </BulkActionBar>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('deleteTitle', { count: products.length })}
        description={t('deleteDescription')}
        confirmLabel={t('deleteConfirm', { count: products.length })}
        cancelLabel={tLists('cancel')}
        closeLabel={tDialog('close')}
        tone="danger"
        pending={busy}
        onConfirm={() => void run('delete')}
      />
    </>
  );
}
