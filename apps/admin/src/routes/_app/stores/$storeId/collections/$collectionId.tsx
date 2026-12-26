import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useMemo } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { collectionProductsQuery, collectionQuery } from '../../../../../api.ts';
import { CollectionEditor } from '../../../../../catalog/collection-editor.tsx';
import { RouteError } from '../../../../../components/route-states.tsx';
import { MetafieldsSection } from '../../../../../metafields/metafields-section.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreCurrency } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** A collection (CAT-004, CAT-005; P2.6.3). */
export const Route = createFileRoute('/_app/stores/$storeId/collections/$collectionId')({
  component: CollectionPage,
});

function CollectionPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="collections:read">
      <CollectionLoader />
    </RequirePermission>
  );
}

function CollectionLoader(): JSX.Element {
  const t = useTranslations('admin.collections.editor');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { collectionId } = Route.useParams();
  const locale = useLocale();
  const currency = useStoreCurrency();
  const collection = useQuery(collectionQuery(api, store.id, collectionId));
  const manual = collection.data?.kind === 'manual';
  const products = useQuery({
    ...collectionProductsQuery(api, store.id, collectionId),
    enabled: manual,
  });
  const conventions = useMemo(
    () => (currency === null ? null : { locale, currency }),
    [locale, currency],
  );
  if (collection.isError) {
    return <RouteError error={collection.error} reset={() => void collection.refetch()} />;
  }
  if (products.isError) {
    return <RouteError error={products.error} reset={() => void products.refetch()} />;
  }
  if (collection.isPending || conventions === null || (manual && products.isPending)) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  return (
    <div className="flex flex-col gap-6 pb-24">
      <CollectionEditor
        key={collection.data.id}
        api={api}
        store={store}
        collection={collection.data}
        products={manual ? (products.data ?? []) : null}
        conventions={conventions}
      />
      <MetafieldsSection
        key={`fields of ${collection.data.id}`}
        api={api}
        store={store}
        ownerType="collection"
        ownerId={collection.data.id}
      />
    </div>
  );
}
