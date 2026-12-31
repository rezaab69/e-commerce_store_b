// `@sb/theme-sdk`: everything a theme imports (storefront §3). Themes may import only this entry,
// React and their own files (engineering standards §1).
/** An amount in integer minor units with its currency, as data carries prices. */
export type { Money as MoneyValue } from '@sb/core';

export type {
  ArticleOptions,
  ArticlePage,
  CollectionListing,
  ListingOptions,
  ListingPage,
  ListOptions,
  ProductReviews,
  Reference,
  SearchResults,
  StorefrontClient,
} from './data/client.ts';
export {
  hasFilters,
  LISTING_FIELDS,
  listingUrl,
  optionFieldValue,
  priceFieldValue,
  PRODUCT_SORTS,
  type ProductListing,
  type ProductSort,
  readListing,
  withoutFilters,
} from './data/listing.ts';
export type {
  RichTextHtml,
  StorefrontArticle,
  StorefrontArticleSummary,
  StorefrontBlog,
  StorefrontCollection,
  StorefrontFacets,
  StorefrontImage,
  StorefrontMenu,
  StorefrontMenuItem,
  StorefrontPage,
  StorefrontPolicy,
  StorefrontProduct,
  StorefrontProductSummary,
  StorefrontRating,
  StorefrontReview,
  StorefrontVariant,
} from './data/types.ts';
export {
  defineBlock,
  defineSection,
  defineTheme,
  type ThemeDefinition,
  ThemeDefinitionError,
} from './define.ts';
export type {
  AnySectionDefinition,
  BlockAttributes,
  BlockDefinition,
  BlockInstance,
  Loader,
  LoadedBlock,
  LoaderArgs,
  PresetBlock,
  RouteContext,
  RouteResource,
  SectionComponent,
  SectionDefinition,
  SectionPreset,
  SectionProps,
  ThemeInstanceData,
  ThemeMigration,
} from './definitions.ts';
export type { TemplateKey } from './document/template.ts';
export {
  Block,
  type BlockElement,
  blockAttributes,
  type BlockProps,
  editable,
  type EditableAttributes,
  editableAttributes,
} from './primitives/editor.tsx';
export { AppBlock, type AppBlockProps } from './primitives/app-block.tsx';
export { currentStore, type StoreInfo, storeMoney, themeSettings } from './primitives/context.ts';
export { CustomHtml, type CustomHtmlProps } from './primitives/custom-html.tsx';
export { Form, type FormProps } from './primitives/form.tsx';
export { Image, type ImageProps } from './primitives/image.tsx';
export { Link, type LinkProps } from './primitives/link.tsx';
export {
  formatMoney,
  Money,
  type MoneyProps,
  Price,
  type PriceProps,
} from './primitives/money.tsx';
export { RichText, type RichTextProps } from './primitives/rich-text.tsx';
export {
  ALIGNMENTS,
  type Alignment,
  type ChoiceDescriptor,
  type ImageValue,
  type LinkValue,
  type ResolvedLink,
  type ResolvedSetting,
  type ResolvedSettings,
  s,
  type Setting,
  type SettingsSchema,
  SPACING_SCALE,
  type Spacing,
  type StoredSetting,
  type StoredSettings,
  type TokenDescriptor,
} from './settings.ts';
export { css } from './styles.ts';
export { formatDate } from './primitives/date.ts';
export { videoEmbed, type VideoEmbed } from './video.ts';
export {
  type MessageKey,
  type MessageTree,
  type MessageValues,
  type Translate,
  translator,
} from './text.ts';
