// `@sb/theme-base/kit`: what the other first-party themes build with (P5.8.2). They share the base
// theme's sections, settings and styles, and bring their own header, sections, look and templates.
// A change here reaches every theme: additive, like the base theme's own (storefront §13).
import { settings } from './global-settings.ts';

export { appBlock } from './blocks/app.ts';
export { textBlock } from './blocks/text.ts';
export { CollectionGrid } from './components/collection-card.tsx';
export {
  HeaderAccount,
  HeaderBrand,
  HeaderCart,
  HeaderDrawer,
  headerItems,
  HeaderMenu,
  HeaderSearch,
  headerSettings,
  headerStyles,
  loadHeaderMenu,
  menuStyle,
  SkipLink,
} from './components/header-parts.tsx';
export { ArrowIcon, CloseIcon, MenuIcon, MinusIcon, PlusIcon } from './components/icons.tsx';
export {
  type ProductGridComponent,
  ProductGrid,
  type ProductGridProps,
} from './components/product-card.tsx';
export {
  BuyForm,
  clientVariants,
  firstForSale,
  pickerOptions,
  renderedPrices,
} from './components/product-parts.tsx';
export { RatingLine } from './components/stars.tsx';
export { SearchForm } from './components/search-form.tsx';
export { COLOR_SCHEMES, colorScheme, columns } from './settings.ts';
export { sharedSections, sharedSectionsWith } from './shared-sections.ts';
export { baseStyles } from './styles/base.ts';

type GlobalSettings = typeof settings;

/** The base theme's global settings with other defaults: a theme's own look. */
export function settingsWith(
  defaults: Partial<Record<keyof GlobalSettings, string | number>>,
): GlobalSettings {
  return Object.fromEntries(
    Object.entries(settings).map(([key, descriptor]) => [
      key,
      key in defaults
        ? { ...descriptor, default: defaults[key as keyof GlobalSettings] }
        : descriptor,
    ]),
  ) as GlobalSettings;
}
