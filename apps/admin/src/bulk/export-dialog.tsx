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

const ALL = 'all';

export interface ExportDialogProps {
  readonly store: MeStore;
  readonly kind: ExportKind;
  /** The current view's filters (product exports); none or empty: there is no view to export. */
  readonly filters?: ProductFilters;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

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
  const products = kind === 'product_export';
  const filtered = Object.values(filters).some((value) => value !== undefined);
  const [scope, setScope] = useState<'view' | 'all'>('view');
  const [location, setLocation] = useState(ALL);
  const [sending, setSending] = useState(false);
  const locations = useQuery({ ...locationsQuery(api, store.id), enabled: open && !products });
  const active = (locations.data?.data ?? []).filter(({ isActive }) => isActive);

  const submit = async () => {
    setSending(true);
    const body: CreateBody = products
      ? { kind, filters: filtered && scope === 'view' ? filters : {} }
      : { kind, ...(location === ALL ? {} : { locationId: location }) };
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
            <DialogTitle>{products ? t('productsTitle') : t('inventoryTitle')}</DialogTitle>
          </DialogHeader>
          {products && filtered ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">{t('scope')}</legend>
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
                  {value === 'view' ? t('currentView') : t('allProducts')}
                </label>
              ))}
            </fieldset>
          ) : null}
          {!products && active.length > 1 ? (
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
