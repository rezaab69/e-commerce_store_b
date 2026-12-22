# `@sb/theme-base`

The platform's reference theme, installed and published in every new store (P3-WP2) and built out in P3-WP5 ([storefront §14](../../docs/architecture/05-storefront-and-theme-engine.md)).

| Part | Where |
| --- | --- |
| Global settings (colors, typography, layout), two style presets (`classic`, `midnight`), four color schemes | `src/theme.tsx`, `src/settings.ts` |
| Design tokens and shared styles, with logical properties only | `src/styles/base.ts` |
| Sections: announcement bar, header, footer; hero, featured collection, collection list, image with text, rich text, multi-column; product main and recommendations; collection banner, products and grid; search; page; cart; not found | `src/sections/` |
| Shared blocks and components (product and collection cards, search form, icons) | `src/blocks/`, `src/components/` |
| Client components: the product form (variant picker that follows `?variant=`, quantity, buy buttons) and the predictive search field; the cart's count, drawer and contents | `src/client/` |
| Text: an ICU catalog per language, English for now; it also names the editor's setting groups (`groups.*`) and color schemes (`colorSchemes.*`) | `locales/`, `src/text.ts` (`t` typed by `en.json`) |
| Menus (1.2.0): the header shows the menu chosen in its settings or else the store's `main-menu`, the footer its own or else `footer` | `src/sections/header.tsx`, `src/sections/footer.tsx` |
| Search and filtering (1.3.0): the collection's products and the search results with sorting, facets in a GET form of the page (works without JavaScript), the filters applied as links that remove them, next and first page, and a notice while filters or search are unavailable; the search form's field suggests products and collections as one types (a WAI-ARIA combobox), in the header's search disclosure, the search page and the 404 page | `src/components/product-listing.tsx`, `src/sections/collection-products.tsx`, `src/sections/main-search.tsx`, `src/client/predictive-search.tsx` |
| Fonts (1.4.0): a text font and a heading font from the curated catalog, both the device's sans-serif by default; the `midnight` preset uses Inter and Fraunces | `src/theme.tsx`, `src/styles/base.ts` |
| Cart (1.5.0): the number of items beside the header's icon, a drawer the header opens (a setting; a modal dialog, so the browser keeps focus and closes it with Escape), the cart's page with an optional note, and the product form that adds from the page. The page has no checkout button until checkout exists (P4-WP7) | `src/client/cart.tsx`, `src/client/product-form.tsx`, `src/sections/main-cart.tsx`, `src/sections/header.tsx` |

Every section has presets and an empty state. The storefront's theme playground renders all of them and every template (`apps/storefront/README.md`). `src/theme.test.tsx` renders them with the SDK's sample store, checks the default templates and checks AA contrast for every color scheme of both presets.

| Entry | For | Holds |
| --- | --- | --- |
| `@sb/theme-base` (`src/theme.tsx`) | The storefront runtime | The theme definition and its sections, written with `@sb/theme-sdk` only |
| `@sb/theme-base/package` (`package.ts`) | The API, without React | The `ThemePackage`: slug, name, author, the manifest and the default templates |

`manifest.json` is generated: `pnpm --filter @sb/theme-base manifest` writes it, and `lint` fails when it is out of date. A change to the manifest or the default templates needs a new `version` in `src/theme.tsx`: a released version is never changed (the API logs a version recorded with another manifest and keeps the recorded one). `templates/*.json` are the documents a store receives when it installs the theme; `src/theme.test.tsx` checks them with `checkThemePackage`.
