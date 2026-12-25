// `@sb/theme-sdk/client`: what a theme's client components import (storefront §3.2, §14
// Performance). Only what runs in the browser, so that a client component does not bring the
// SDK's server code into the page's JavaScript.
export {
  type PredictiveSearchOptions,
  type PredictiveSearchState,
  usePredictiveSearch,
} from './use-predictive-search.ts';
export type { SuggestedCollection, SuggestedProduct, Suggestions } from './suggestions.ts';
export { HoneypotField } from './honeypot-field.tsx';
export { SHOPPER_FORM_PATHS, type ShopperFormName, STORE_PASSWORD_FORM } from './shopper-form.ts';
export { type ShopperFormState, type UseShopperForm, useShopperForm } from './use-shopper-form.ts';
export {
  CART_ADDED_EVENT,
  type CartAdded,
  resetPageCart,
  type UseCart,
  useCart,
} from './use-cart.ts';
export type { CartOutcome, CartState } from './cart-store.ts';
export type {
  CartAddition,
  CartNoticeText,
  ShownCart,
  ShownAutomaticDiscount,
  ShownCartDiscountCode,
  ShownCartLine,
} from './cart.ts';
