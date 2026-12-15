// `@sb/theme-sdk/runtime`: what the storefront runtime uses to render themes. Themes may not import
// it (the theme lint rule, engineering standards §1).
export { type ListOptions, type Reference, tagStorefrontClient } from '../data/client.ts';
export { LOADER_TIMEOUT_MS, type LoaderOutcome, runLoader } from '../data/loader.ts';
export {
  configureRenderContext,
  type PrimitiveLabels,
  type RenderContext,
} from '../primitives/context.ts';
export { catalogKeys, type MessageTree } from '../text.ts';
export { EDITOR_ATTRIBUTES, SectionFrame, type SectionFrameProps } from '../primitives/editor.tsx';
export { linkHref, PREVIEW_PARAMETER } from '../primitives/link.tsx';
export { createStorefrontClient, type StorefrontApi } from './api-client.ts';
export { loadSection, type SectionLoadInput, trustedHtml } from './sections.ts';
export {
  SAMPLE,
  sampleDocument,
  sampleReferences,
  sampleRoute,
  sampleStorefront,
  withSampleSettings,
} from './sample.ts';
