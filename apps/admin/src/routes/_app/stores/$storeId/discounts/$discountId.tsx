import { LoadingState, Skeleton } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { discountQuery } from '../../../../../api.ts';
import { RouteError } from '../../../../../components/route-states.tsx';
import { DiscountEditor } from '../../../../../discounts/discount-editor.tsx';
import { useDiscountConventions } from '../../../../../discounts/use-discount-conventions.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** A discount (DSC-001, DSC-002; P4.5.5). */
export const Route = createFileRoute('/_app/stores/$storeId/discounts/$discountId')({
  component: DiscountPage,
});

function DiscountPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="discounts:read">
      <DiscountLoader />
    </RequirePermission>
  );
}

function DiscountLoader(): JSX.Element {
  const t = useTranslations('admin.discounts.editor');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { discountId } = Route.useParams();
  const conventions = useDiscountConventions();
  const discount = useQuery(discountQuery(api, store.id, discountId));
  if (discount.isError) {
    return <RouteError error={discount.error} reset={() => void discount.refetch()} />;
  }
  if (discount.isPending || conventions === null) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </LoadingState>
    );
  }
  return (
    <DiscountEditor
      key={discount.data.id}
      api={api}
      store={store}
      discount={discount.data}
      conventions={conventions}
    />
  );
}
