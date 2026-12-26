import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useMemo } from 'react';
import { useTranslations } from 'use-intl';

import { inventoryLevelsQuery, productQuery } from '../../../../../api.ts';
import { ProductEditor } from '../../../../../catalog/product-editor.tsx';
import { useCatalogConventions } from '../../../../../catalog/use-conventions.ts';
import { RouteError } from '../../../../../components/route-states.tsx';
import {
  MetafieldsSection,
  VariantMetafields,
} from '../../../../../metafields/metafields-section.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreDetails } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** A product (CAT-001 to CAT-003, P2.6.2). */
export const Route = createFileRoute('/_app/stores/$storeId/products/$productId')({
  component: ProductPage,
});

function ProductPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="products:read">
      <ProductLoader />
    </RequirePermission>
  );
}

function ProductLoader(): JSX.Element {
  const t = useTranslations('admin.products.editor');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { productId } = Route.useParams();
  const product = useQuery(productQuery(api, store.id, productId));
  const readsStock = can(store, 'inventory:read');
  // A product has at most 100 variants unless the platform allows more: one page of levels.
  const levels = useQuery({
    ...inventoryLevelsQuery(api, store.id, { productId, limit: 100 }),
    enabled: readsStock,
  });
  const conventions = useCatalogConventions(store);
  const details = useStoreDetails();
  const onHand = useMemo(
    () =>
      levels.data === undefined
        ? null
        : new Map(levels.data.data.map((level) => [level.variantId, level.onHand])),
    [levels.data],
  );
  if (product.isError)
    return <RouteError error={product.error} reset={() => void product.refetch()} />;
  if (product.isPending || conventions === null || (readsStock && levels.isPending)) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  const { id, variants } = product.data;
  return (
    <div className="flex flex-col gap-6 pb-24">
      <ProductEditor
        // Another product starts a new form; refetches never replace what is being edited.
        key={id}
        api={api}
        store={store}
        product={product.data}
        onHand={onHand}
        conventions={conventions}
        domain={details.data?.primaryDomain ?? null}
      />
      <MetafieldsSection
        key={`fields of ${id}`}
        api={api}
        store={store}
        ownerType="product"
        ownerId={id}
      />
      <VariantMetafields key={`variants of ${id}`} api={api} store={store} variants={variants} />
    </div>
  );
}
