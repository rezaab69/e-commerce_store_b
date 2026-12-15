// `@sb/theme-sdk/client`: what a theme's client components import (storefront §3.2, §14
// Performance). Only what runs in the browser, so that a client component does not bring the
// SDK's server code into the page's JavaScript.
export {
  type PredictiveSearchOptions,
  type PredictiveSearchState,
  usePredictiveSearch,
} from './use-predictive-search.ts';
export type { SuggestedCollection, SuggestedProduct, Suggestions } from './suggestions.ts';
