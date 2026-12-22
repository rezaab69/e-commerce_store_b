// The cart's text for its client components, in the store's language.
import type { CartLabels } from '../client/cart.tsx';
import { t } from '../text.ts';

export function cartLabels(): CartLabels {
  return {
    title: t('cart.title'),
    loading: t('cart.loading'),
    empty: t('cart.empty'),
    unavailable: t('cart.unavailable'),
    failed: t('cart.failed'),
    retry: t('cart.retry'),
    changes: t('cart.changes'),
    dismiss: t('cart.dismiss'),
    quantity: t('product.quantity'),
    decrease: t('product.decreaseQuantity'),
    increase: t('product.increaseQuantity'),
    remove: t('cart.remove'),
    unitPrice: t('product.price'),
    formerPrice: t('cart.formerPrice'),
    subtotal: t('cart.subtotal'),
    discount: t('cart.discount'),
    total: t('cart.total'),
    later: t('cart.later'),
    laterWithTax: t('cart.laterWithTax'),
    note: t('cart.note'),
    discountCode: t('cart.discountCode'),
    applyCode: t('cart.applyCode'),
  };
}
