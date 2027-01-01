import {
  Badge,
  LoadingState,
  Page,
  PageHeader,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { locationsQuery } from '../../../../../api.ts';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/**
 * Settings → Locations (P2.6.5): where the store keeps stock. Every store has its default
 * location; adding and editing locations arrives with multi-location inventory (P9).
 */
export const Route = createFileRoute('/_app/stores/$storeId/settings/locations')({
  component: LocationsPage,
});

function LocationsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="inventory:read">
      <Locations />
    </RequirePermission>
  );
}

function Locations(): JSX.Element {
  const t = useTranslations('admin.settings.locations');
  const tSettings = useTranslations('admin.settings');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const formatters = useStoreFormatters();
  const locations = useQuery(locationsQuery(api, store.id));
  return (
    <Page width="form">
      <PageHeader
        title={t('title')}
        description={t('description')}
        back={
          <Link
            to="/stores/$storeId/settings"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {tSettings('title')}
          </Link>
        }
      />
      {locations.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : locations.isError ? (
        <ListFailed error={locations.error} retry={() => void locations.refetch()} />
      ) : (
        <TableCard>
          <Table stacked>
            <TableCaption className="sr-only">{t('title')}</TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col">{t('columns.name')}</TableHead>
                <TableHead scope="col">{t('columns.status')}</TableHead>
                <TableHead scope="col">{t('columns.created')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {locations.data.data.map((location) => (
                <TableRow key={location.id}>
                  <TableCell className="font-medium">
                    {location.name}
                    {location.isDefault ? (
                      <Badge tone="accent" className="ms-2">
                        {t('default')}
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Badge tone={location.isActive ? 'success' : 'neutral'}>
                      {location.isActive ? t('active') : t('inactive')}
                    </Badge>
                  </TableCell>
                  <TableCell label={t('columns.created')}>
                    {formatters.date(new Date(location.createdAt))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      <p className="text-sm text-fg-muted">{t('more')}</p>
    </Page>
  );
}
