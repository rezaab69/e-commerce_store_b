import { LoadingState, Skeleton } from '@sb/ui';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { ProductEditor } from '../../../../../catalog/product-editor.tsx';
import { useCatalogConventions } from '../../../../../catalog/use-conventions.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreDetails } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** A new product (CAT-001, journey J2). */
export const Route = createFileRoute('/_app/stores/$storeId/products/new')({
  component: NewProductPage,
});

function NewProductPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="products:write">
      <NewProduct />
    </RequirePermission>
  );
}

function NewProduct(): JSX.Element {
  const t = useTranslations('admin.products.editor');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const conventions = useCatalogConventions(store);
  const details = useStoreDetails();
  if (conventions === null) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  return (
    <ProductEditor
      api={api}
      store={store}
      product={null}
      onHand={null}
      conventions={conventions}
      domain={details.data?.primaryDomain ?? null}
    />
  );
}
