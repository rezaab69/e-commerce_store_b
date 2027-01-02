import { ApiError } from '@sb/api-client';
import { INVENTORY_ADJUSTMENT_REASONS } from '@sb/contracts';
import {
  Badge,
  BulkActionBar,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Drawer,
  DrawerContent,
  DrawerTitle,
  EmptyState,
  Input,
  Label,
  LoadingState,
  Page,
  PageHeader,
  Pagination,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@sb/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { HistoryIcon, WarehouseIcon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';
import { z } from 'zod';

import {
  type AdminApi,
  type InventoryLevel,
  inventoryLevelsQuery,
  locationsQuery,
  type MeStore,
} from '../../../../../api.ts';
import { ExportDialog } from '../../../../../bulk/export-dialog.tsx';
import { ImportWizard } from '../../../../../bulk/import-wizard.tsx';
import { messageKeyOf, problemCodeOf, useDescribeFailure } from '../../../../../errors.ts';
import { countsOf } from '../../../../../inventory/counts.ts';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import {
  cursorSearchFields,
  firstPage,
  nextPage,
  previousPage,
} from '../../../../../lists/pages.ts';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

const Id = z.string().min(1).max(64).optional().catch(undefined);

const inventorySearch = z.object({
  locationId: Id,
  productId: Id,
  ...cursorSearchFields,
});

/** Stock by variant at one location, counted in place (INV-001 to INV-003, P2.6.4). */
export const Route = createFileRoute('/_app/stores/$storeId/inventory/')({
  validateSearch: inventorySearch,
  component: InventoryPage,
});

const PAGE_SIZE = 50;

/** The title the API gives the one variant of a product without options. */
const DEFAULT_VARIANT_TITLE = 'Default';

type Reason = (typeof INVENTORY_ADJUSTMENT_REASONS)[number];

function InventoryPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="inventory:read">
      <Inventory />
    </RequirePermission>
  );
}

function Inventory(): JSX.Element {
  const t = useTranslations('admin.inventory');
  const tLists = useTranslations('admin.lists');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const locale = useLocale();
  const editable = can(store, 'inventory:write');
  const locations = useQuery(locationsQuery(api, store.id));
  const levels = useQuery(
    inventoryLevelsQuery(api, store.id, {
      limit: PAGE_SIZE,
      ...(search.locationId === undefined ? {} : { locationId: search.locationId }),
      ...(search.productId === undefined ? {} : { productId: search.productId }),
      ...(search.cursor === undefined ? {} : { cursor: search.cursor }),
    }),
  );
  /** Counts typed in the table, by variant; kept across pages until saved or discarded. */
  const [edits, setEdits] = useState<ReadonlyMap<string, string>>(() => new Map());
  /** What was on hand for every edited variant, when it was edited. */
  const [before, setBefore] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<InventoryLevel | null>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const tBulk = useTranslations('admin.bulk');
  const counted = countsOf(edits, before, locale);
  const changes = counted.ok ? counted.changes : [];
  const active = (locations.data?.data ?? []).filter((location) => location.isActive);
  const locationId =
    search.locationId ?? active.find((location) => location.isDefault)?.id ?? undefined;

  const edit = (level: InventoryLevel, text: string) => {
    setEdits(new Map(edits).set(level.variantId, text));
    if (!before.has(level.variantId)) setBefore(new Map(before).set(level.variantId, level.onHand));
    if (invalid.has(level.variantId)) {
      const next = new Set(invalid);
      next.delete(level.variantId);
      setInvalid(next);
    }
  };
  const discard = () => {
    setEdits(new Map());
    setBefore(new Map());
    setInvalid(new Set());
  };

  return (
    <Page className="pb-24">
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={
                search.productId === undefined &&
                search.cursor === undefined &&
                levels.data?.data.length === 0
              }
              onClick={() => {
                setExporting(true);
              }}
            >
              {tBulk('exportStock')}
            </Button>
            {editable ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setImporting(true);
                }}
              >
                {tBulk('importStock')}
              </Button>
            ) : null}
          </>
        }
      />
      <ImportWizard
        store={store}
        kind="inventory_import"
        open={importing}
        onOpenChange={setImporting}
      />
      <ExportDialog
        store={store}
        kind="inventory_export"
        open={exporting}
        onOpenChange={setExporting}
      />
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {active.length > 1 ? (
          <LocationSelect
            value={locationId}
            locations={active}
            onChange={(id) => {
              discard();
              void navigate({ search: (current) => firstPage({ ...current, locationId: id }) });
            }}
          />
        ) : null}
        {search.productId === undefined ? null : (
          <Button
            variant="secondary"
            onClick={() => {
              void navigate({
                search: (current) => firstPage({ ...current, productId: undefined }),
              });
            }}
          >
            {t('allProducts')}
          </Button>
        )}
      </div>
      {editable && edits.size > 0 ? (
        <BulkActionBar
          summary={t('pending', { count: edits.size })}
          clearLabel={t('discard')}
          onClear={discard}
        >
          <Button
            onClick={() => {
              if (!counted.ok) {
                setInvalid(new Set(counted.invalid));
                return;
              }
              if (counted.changes.length === 0) {
                discard();
                return;
              }
              setSaving(true);
            }}
          >
            {t('save')}
          </Button>
        </BulkActionBar>
      ) : null}
      {levels.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : levels.isError ? (
        <ListFailed error={levels.error} retry={() => void levels.refetch()} />
      ) : levels.data.data.length === 0 ? (
        <EmptyState
          icon={<WarehouseIcon aria-hidden />}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          action={
            can(store, 'products:read') ? (
              <Button asChild variant="secondary">
                <Link to="/stores/$storeId/products" params={{ storeId: store.id }}>
                  {t('toProducts')}
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <LevelsTable
            store={store}
            levels={levels.data.data}
            edits={edits}
            invalid={invalid}
            editable={editable}
            onEdit={edit}
            onHistory={setHistory}
          />
          <Pagination
            label={t('pages')}
            previousLabel={tLists('previous')}
            nextLabel={tLists('next')}
            hasPrevious={search.cursor !== undefined}
            hasNext={levels.data.page.nextCursor !== null}
            onPrevious={() => {
              void navigate({ search: (current) => previousPage(current) });
            }}
            onNext={() => {
              const cursor = levels.data.page.nextCursor;
              if (cursor === null) return;
              void navigate({ search: (current) => nextPage(current, cursor) });
            }}
          />
        </>
      )}
      <AdjustDialog
        api={api}
        store={store}
        open={saving}
        onOpenChange={setSaving}
        locationId={locationId}
        changes={changes}
        onDone={discard}
      />
      <HistoryDrawer
        api={api}
        store={store}
        level={history}
        onClose={() => {
          setHistory(null);
        }}
      />
    </Page>
  );
}

function LocationSelect({
  value,
  locations,
  onChange,
}: {
  readonly value: string | undefined;
  readonly locations: readonly { readonly id: string; readonly name: string }[];
  readonly onChange: (id: string) => void;
}): JSX.Element {
  const t = useTranslations('admin.inventory');
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{t('location')}</Label>
      <Select {...(value === undefined ? {} : { value })} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {locations.map((location) => (
            <SelectItem key={location.id} value={location.id}>
              {location.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function LevelsTable({
  store,
  levels,
  edits,
  invalid,
  editable,
  onEdit,
  onHistory,
}: {
  readonly store: MeStore;
  readonly levels: readonly InventoryLevel[];
  readonly edits: ReadonlyMap<string, string>;
  readonly invalid: ReadonlySet<string>;
  readonly editable: boolean;
  readonly onEdit: (level: InventoryLevel, text: string) => void;
  readonly onHistory: (level: InventoryLevel) => void;
}): JSX.Element {
  const t = useTranslations('admin.inventory');
  const formatters = useStoreFormatters();
  const errorId = useId();
  return (
    <TableCard>
      <Table stacked>
        <TableCaption className="sr-only">{t('title')}</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead scope="col">{t('columns.variant')}</TableHead>
            <TableHead scope="col">{t('columns.sku')}</TableHead>
            <TableHead scope="col" className="text-end">
              {t('columns.committed')}
            </TableHead>
            <TableHead scope="col" className="text-end">
              {t('columns.available')}
            </TableHead>
            <TableHead scope="col">{t('columns.onHand')}</TableHead>
            <TableHead scope="col">
              <span className="sr-only">{t('columns.history')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {levels.map((level) => {
            const name =
              level.variant.title === DEFAULT_VARIANT_TITLE
                ? level.product.title
                : `${level.product.title} — ${level.variant.title}`;
            const wrong = invalid.has(level.variantId);
            return (
              <TableRow key={level.variantId} className="relative">
                <TableCell>
                  <div className="@max-2xl/stack:pe-11">
                    <Link
                      to="/stores/$storeId/products/$productId"
                      params={{ storeId: store.id, productId: level.product.id }}
                      className="font-medium hover:underline"
                    >
                      {level.product.title}
                    </Link>
                    {level.variant.title === DEFAULT_VARIANT_TITLE ? null : (
                      <span className="block text-sm text-fg-muted">{level.variant.title}</span>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-sm @max-2xl/stack:basis-full">
                  {level.variant.sku}
                </TableCell>
                <TableCell label={t('columns.committed')} className="text-end tabular-nums">
                  {formatters.number(level.committed)}
                </TableCell>
                <TableCell label={t('columns.available')} className="text-end tabular-nums">
                  {level.tracked ? formatters.number(level.available) : null}
                </TableCell>
                <TableCell label={t('columns.onHand')}>
                  {!level.tracked ? (
                    <Badge tone="neutral">{t('notTracked')}</Badge>
                  ) : editable ? (
                    <div className="inline-flex flex-col gap-1 align-middle">
                      <Input
                        aria-label={t('onHandOf', { variant: name })}
                        aria-invalid={wrong}
                        aria-describedby={wrong ? `${errorId}-${level.variantId}` : undefined}
                        inputMode="numeric"
                        autoComplete="off"
                        className="w-28 @max-2xl/stack:w-20"
                        value={edits.get(level.variantId) ?? formatters.number(level.onHand)}
                        onChange={(event) => {
                          onEdit(level, event.target.value);
                        }}
                      />
                      {wrong ? (
                        <p
                          id={`${errorId}-${level.variantId}`}
                          className="text-xs font-medium text-danger"
                        >
                          {t('invalidCount')}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <span className="tabular-nums">{formatters.number(level.onHand)}</span>
                  )}
                </TableCell>
                <TableCell className="@max-2xl/stack:absolute @max-2xl/stack:end-2 @max-2xl/stack:top-2">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('historyOf', { variant: name })}
                    onClick={() => {
                      onHistory(level);
                    }}
                  >
                    <HistoryIcon aria-hidden />
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableCard>
  );
}

/** The reason for the counts, then the adjustment: all or none (INV-002). */
function AdjustDialog({
  api,
  store,
  open,
  onOpenChange,
  locationId,
  changes,
  onDone,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly locationId: string | undefined;
  readonly changes: readonly { readonly variantId: string; readonly onHand: number }[];
  readonly onDone: () => void;
}): JSX.Element {
  const t = useTranslations('admin.inventory');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [reason, setReason] = useState<Reason>('correction');
  const reasonId = useId();
  const adjust = useMutation({
    mutationFn: () =>
      api.adjustInventory({
        params: { storeId: store.id },
        body: {
          ...(locationId === undefined ? {} : { locationId }),
          reason,
          changes: changes.map(({ variantId, onHand }) => ({ variantId, onHand })),
        },
      }),
    meta: { failures: 'local' },
    onSuccess: async ({ levels }) => {
      onOpenChange(false);
      onDone();
      toast({ title: t('saved', { count: levels.length }), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'inventory'] });
    },
    onError: (error) => {
      onOpenChange(false);
      const code = problemCodeOf(error);
      toast({
        title: t('saveFailed'),
        description:
          code === 'insufficient_stock'
            ? t('insufficientStock')
            : error instanceof ApiError && error.status === 422
              ? t('rejected')
              : describeFailure(error),
        tone: 'danger',
      });
    },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('reasonTitle', { count: changes.length })}</DialogTitle>
          <DialogDescription>{t('reasonDescription')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          <Label htmlFor={reasonId}>{t('reason')}</Label>
          <Select
            value={reason}
            onValueChange={(value) => {
              setReason(value as Reason);
            }}
          >
            <SelectTrigger id={reasonId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INVENTORY_ADJUSTMENT_REASONS.map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`reasons.${messageKeyOf(value)}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t('cancel')}
          </Button>
          <Button
            disabled={adjust.isPending}
            onClick={() => {
              adjust.mutate();
            }}
          >
            {t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A variant's stock history at the location, newest first (INV-003). */
function HistoryDrawer({
  api,
  store,
  level,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly level: InventoryLevel | null;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.inventory');
  const tLists = useTranslations('admin.lists');
  const formatters = useStoreFormatters();
  const movements = useInfiniteQuery({
    queryKey: [
      'stores',
      store.id,
      'inventory',
      'movements',
      'history',
      level?.variantId,
      level?.locationId,
    ] as const,
    queryFn: ({ pageParam, signal }) =>
      api.listInventoryMovements(
        {
          params: { storeId: store.id },
          query: {
            limit: 25,
            variantId: level?.variantId ?? '',
            locationId: level?.locationId ?? '',
            ...(pageParam === null ? {} : { cursor: pageParam }),
          },
        },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.page.nextCursor,
    enabled: level !== null,
  });
  const rows = movements.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <Drawer
      open={level !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DrawerContent
        closeLabel={t('closeHistory')}
        aria-describedby={undefined}
        className="start-auto end-0 w-96 border-e-0 border-s"
      >
        <DrawerTitle className="pe-10 text-lg font-semibold tracking-tight">
          {level === null
            ? ''
            : t('historyTitle', {
                variant:
                  level.variant.title === DEFAULT_VARIANT_TITLE
                    ? level.product.title
                    : `${level.product.title} — ${level.variant.title}`,
              })}
        </DrawerTitle>
        {movements.isPending ? (
          <LoadingState label={t('loading')}>
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </LoadingState>
        ) : movements.isError ? (
          <ListFailed error={movements.error} retry={() => void movements.refetch()} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('noHistory')}</p>
        ) : (
          <ol className="flex flex-col divide-y divide-border">
            {rows.map((movement, index) => (
              <li
                key={`${movement.createdAt}:${String(index)}`}
                className="flex flex-col gap-1 py-3"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">
                    {movement.reason === null
                      ? t(`kinds.${movement.kind}`)
                      : t(`reasons.${messageKeyOf(movement.reason)}`)}
                  </span>
                  <span className="tabular-nums" dir="ltr">
                    {movement.onHandDelta > 0 ? '+' : ''}
                    {formatters.number(movement.onHandDelta)}
                  </span>
                </div>
                <span className="text-sm text-fg-muted">
                  {t('by', {
                    when: formatters.dateTime(new Date(movement.createdAt)),
                    actor: t(`actors.${movement.actor.type}`),
                  })}
                </span>
              </li>
            ))}
          </ol>
        )}
        {movements.hasNextPage ? (
          <Button
            variant="secondary"
            disabled={movements.isFetchingNextPage}
            onClick={() => void movements.fetchNextPage()}
          >
            {tLists('loadMore')}
          </Button>
        ) : null}
      </DrawerContent>
    </Drawer>
  );
}
