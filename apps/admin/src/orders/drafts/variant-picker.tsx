// Choosing what goes into a draft order: a product by searching the catalog, then which of its
// variants. A product without options is chosen at once.
import { ResourcePicker, useToast } from '@sb/ui';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi, Product } from '../../api.ts';
import { ProductPicker } from '../../catalog/product-picker.tsx';
import { useDescribeFailure } from '../../errors.ts';
import { useStoreCurrency, useStoreFormatters } from '../../stores/use-store-formatters.ts';
import { moneyText } from '../order-text.ts';

export interface PickedVariant {
  readonly variantId: string;
  readonly title: string;
  readonly variantTitle: string;
  readonly sku: string | null;
  readonly requiresShipping: boolean;
}

const picked = (product: Product, ids: readonly string[]): PickedVariant[] =>
  product.variants
    .filter(({ id }) => ids.includes(id))
    .map(({ id, title, sku, requiresShipping }) => ({
      variantId: id,
      title: product.title,
      variantTitle: product.options.length === 0 ? '' : title,
      sku,
      requiresShipping,
    }));

export function VariantPicker({
  api,
  storeId,
  open,
  onOpenChange,
  onConfirm,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: (variants: readonly PickedVariant[]) => void;
}): JSX.Element {
  const t = useTranslations('admin.draftOrders.editor');
  const tPicker = useTranslations('admin.products.picker');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const formatters = useStoreFormatters();
  const currency = useStoreCurrency() ?? '';
  const [product, setProduct] = useState<Product | null>(null);
  const [search, setSearch] = useState('');
  const words = search.trim().toLocaleLowerCase();
  const choose = async (productId: string) => {
    try {
      const chosen = await api.getProduct({ params: { storeId, productId } });
      if (chosen.variants.length > 1) setProduct(chosen);
      else
        onConfirm(
          picked(
            chosen,
            chosen.variants.map(({ id }) => id),
          ),
        );
    } catch (error) {
      toast({ title: t('productFailed'), description: describeFailure(error), tone: 'danger' });
    }
  };
  return (
    <>
      <ProductPicker
        api={api}
        storeId={storeId}
        open={open}
        onOpenChange={onOpenChange}
        title={t('addProduct')}
        confirmLabel={t('addProduct')}
        chosen={new Set()}
        multiple={false}
        visibleOnly
        onConfirm={([first]) => {
          onOpenChange(false);
          if (first !== undefined) void choose(first.id);
        }}
      />
      <ResourcePicker
        open={product !== null}
        onOpenChange={() => {
          setProduct(null);
          setSearch('');
        }}
        title={t('chooseVariants', { product: product?.title ?? '' })}
        labels={{
          search: t('searchVariants'),
          confirm: (count) => t('addVariants', { count }),
          cancel: tPicker('cancel'),
          empty: tPicker('noMatch'),
          loading: tPicker('loading'),
          loadMore: tPicker('loadMore'),
        }}
        search={search}
        onSearchChange={setSearch}
        items={(product?.variants ?? [])
          .filter(({ title, sku }) => `${title} ${sku ?? ''}`.toLocaleLowerCase().includes(words))
          .map(({ id, title, sku, price }) => ({
            id,
            title,
            description: [
              moneyText(formatters, { amount: price.amount, currency }),
              ...(sku === null ? [] : [sku]),
            ].join(' · '),
          }))}
        loading={false}
        multiple
        layout="list"
        onConfirm={(ids) => {
          if (product !== null) onConfirm(picked(product, ids));
          setProduct(null);
          setSearch('');
        }}
      />
    </>
  );
}
