// `@sb/theme-sdk/runtime`: what the storefront runtime uses to render themes. Themes may not import
// it (the theme lint rule, engineering standards §1).
export {
  type CacheTag,
  cacheTags,
  type ListOptions,
  type Reference,
  tagStorefrontClient,
} from '../data/client.ts';
export { LOADER_TIMEOUT_MS, type LoaderOutcome, runLoader } from '../data/loader.ts';
export {
  configureRenderContext,
  type PrimitiveLabels,
  type RenderContext,
} from '../primitives/context.ts';
export { EDITOR_ATTRIBUTES, SectionFrame, type SectionFrameProps } from '../primitives/editor.tsx';
export { IMAGE_WIDTHS, sourceWidths } from '../primitives/image.tsx';
export { linkHref, PREVIEW_PARAMETER } from '../primitives/link.tsx';
export { loadSection, type SectionLoadInput, trustedHtml } from './sections.ts';
