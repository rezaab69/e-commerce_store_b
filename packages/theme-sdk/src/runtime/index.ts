// `@sb/theme-sdk/runtime`: what the storefront runtime uses to render themes. Themes may not import
// it (the theme lint rule, engineering standards §1).
export { type ListOptions, type Reference, tagStorefrontClient } from '../data/client.ts';
export { LISTING_PARAMETERS } from '../data/listing.ts';
export { LOADER_TIMEOUT_MS, type LoaderOutcome, runLoader } from '../data/loader.ts';
export {
  configureRenderContext,
  type PrimitiveLabels,
  type RenderContext,
} from '../primitives/context.ts';
export { catalogKeys, type MessageTree } from '../text.ts';
export { EDITOR_ATTRIBUTES, SectionFrame, type SectionFrameProps } from '../primitives/editor.tsx';
export { linkHref } from '../primitives/link.tsx';
export { PREVIEW_PARAMETER, TEMPLATE_PARAMETER } from '../preview.ts';
export {
  SUGGEST_PATH,
  type SuggestedCollection,
  type SuggestedProduct,
  type Suggestions,
  SUGGESTIONS_LIMIT_MAX,
} from '../client/suggestions.ts';
export {
  CART_PAGE,
  CART_PATHS,
  type CartAnswer,
  type CartNoticeText,
  parseCartAnswer,
  type ShownCart,
  type ShownAutomaticDiscount,
  type ShownCartDiscountCode,
  type ShownCartLine,
} from '../client/cart.ts';
export {
  HONEYPOT_FIELD,
  SHOPPER_FORM_PATHS,
  type ShopperFormName,
  type ShopperFormOutcome,
  STORE_PASSWORD_FORM,
} from '../client/shopper-form.ts';
export { createStorefrontClient, type StorefrontApi } from './api-client.ts';
export { matchRoute, type NamedResource, pathSegments, type RouteMatch } from './routes.ts';
export {
  elementCss,
  elementSelector,
  STYLE_ATTRIBUTE,
  type StyledElement,
  styleDefinitions,
  styleKey,
  WAITING_ATTRIBUTE,
} from './element-css.ts';
export { styleSettings, styleValue, styleVariables, variableName } from './style-variables.ts';
export { loadSection, type SectionLoadInput, trustedHtml } from './sections.ts';
export {
  LAMP_WORKS,
  SAMPLE,
  sampleDocument,
  sampleReferences,
  sampleRoute,
  type SampleStore,
  sampleStorefront,
  withSampleSettings,
} from './sample.ts';
export { fashionSample } from './sample-fashion.ts';
