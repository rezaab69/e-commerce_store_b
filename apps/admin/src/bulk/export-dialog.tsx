// The export dialog (P2.7.5; UX §4 "Products"): the products of the list's current view or all of
// them, or the stock at one location or every location, written to a CSV file in the background.
// The job list follows the export and offers its file once it is ready.
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
} from '@sb/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouteContext } from '@tanstack/react-router';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, locationsQuery, type MeStore } from '../api.ts';
import { useDescribeFailure } from '../errors.ts';
import type { ExportKind } from './transfer.ts';

type CreateBody = Parameters<AdminApi['createBulkJob']>[0]['body'];

/** The product list's filters, as an export takes them. */
type ProductFilters = Extract<CreateBody, { kind: 'product_export' }>['filters'];
type CustomerFilters = Extract<CreateBody, { kind: 'customer_export' }>['filters'];
type OrderFilters = Extract<CreateBody, { kind: 'order_export' }>['filters'];
type AuditFilters = Extract<CreateBody, { kind: 'audit_export' }>['filters'];

const TITLES = {
  product_export: 'productsTitle',
  inventory_export: 'inventoryTitle',
  customer_export: 'customersTitle',
  order_export: 'ordersTitle',
  audit_export: 'auditTitle',
} as const satisfies Record<ExportKind, string>;

/** The words of the choice between the list's current view and everything. */
const SCOPES = {
  product_export: { legend: 'scope', view: 'currentView', all: 'allProducts' },
  customer_export: { legend: 'customersScope', view: 'currentCustomers', all: 'allCustomers' },
  order_export: { legend: 'ordersScope', view: 'currentOrders', all: 'allOrders' },
  audit_export: { legend: 'auditScope', view: 'currentAudit', all: 'allAudit' },
} as const satisfies Partial<Record<ExportKind, Record<'legend' | 'view' | 'all', string>>>;

const ALL = 'all';

export type ExportDialogProps = {
  readonly store: MeStore;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
} & (
  | {
      readonly kind: 'product_export';
      /** The current view's filters; none or empty: there is no view to export. */
      readonly filters?: ProductFilters;
    }
  | { readonly kind: 'customer_export'; readonly filters?: CustomerFilters }
  | { readonly kind: 'order_export'; readonly filters?: OrderFilters }
  | { readonly kind: 'audit_export'; readonly filters?: AuditFilters }
  | { readonly kind: 'inventory_export'; readonly filters?: undefined }
);

export function ExportDialog({
  store,
  kind,
  filters = {},
  open,
  onOpenChange,
}: ExportDialogProps): JSX.Element {
  const t = useTranslations('admin.bulk.exportDialog');
  const tDialog = useTranslations('ui.dialog');
  const { api, ids } = useRouteContext({ from: '/_app/stores/$storeId' });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const scopeId = useId();
  const locationId = useId();
  const inventory = kind === 'inventory_export';
  const filtered = Object.values(filters).some((value) => value !== undefined);
  const [scope, setScope] = useState<'view' | 'all'>('view');
  const [location, setLocation] = useState(ALL);
  const [sending, setSending] = useState(false);
  const locations = useQuery({ ...locationsQuery(api, store.id), enabled: open && inventory });
  const active = (locations.data?.data ?? []).filter(({ isActive }) => isActive);

  const submit = async () => {
    setSending(true);
    const body = (
      inventory
        ? { kind, ...(location === ALL ? {} : { locationId: location }) }
        : { kind, filters: filtered && scope === 'view' ? filters : {} }
    ) as CreateBody;
    try {
      await api.createBulkJob({
        params: { storeId: store.id },
        body,
        idempotencyKey: ids.next(),
      });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'bulk-jobs'] });
      toast({ title: t('started'), description: t('startedDescription'), tone: 'success' });
      onOpenChange(false);
      void navigate({ to: '/stores/$storeId/bulk-jobs', params: { storeId: store.id } });
    } catch (error) {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={tDialog('close')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t(TITLES[kind])}</DialogTitle>
          </DialogHeader>
          {kind !== 'inventory_export' && filtered ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">{t(SCOPES[kind].legend)}</legend>
              {(['view', 'all'] as const).map((value) => (
                <label key={value} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={scopeId}
                    value={value}
                    checked={scope === value}
                    onChange={() => {
                      setScope(value);
                    }}
                  />
                  {t(SCOPES[kind][value])}
                </label>
              ))}
            </fieldset>
          ) : null}
          {inventory && active.length > 1 ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={locationId}>{t('location')}</Label>
              <Select value={location} onValueChange={setLocation}>
                <SelectTrigger id={locationId}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{t('allLocations')}</SelectItem>
                  {active.map(({ id, name }) => (
                    <SelectItem key={id} value={id}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={sending}>
              {t('submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
