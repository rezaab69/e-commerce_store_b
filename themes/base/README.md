# `@sb/theme-base`

The platform's reference theme, installed and published in every new store (P3-WP2) and built out in P3-WP5 ([storefront §14](../../docs/architecture/05-storefront-and-theme-engine.md)).

| Part | Where |
| --- | --- |
| Global settings (colors, typography, layout), two style presets (`classic`, `midnight`), four color schemes | `src/theme.tsx`, `src/settings.ts` |
| Design tokens and shared styles, with logical properties only | `src/styles/base.ts` |
| Sections: announcement bar, header, footer; hero, featured collection, collection list, image with text, rich text, multi-column; product main and recommendations; collection banner, products and grid; search; page; not found | `src/sections/` |
| Shared blocks and components (product and collection cards, search form, icons) | `src/blocks/`, `src/components/` |
| The product form, the theme's only client component: variant picker that follows `?variant=`, quantity, buy buttons | `src/client/product-form.tsx` |
| Text: an ICU catalog per language, English for now; it also names the editor's setting groups (`groups.*`) and color schemes (`colorSchemes.*`) | `locales/`, `src/text.ts` (`t` typed by `en.json`) |
| Menus (1.2.0): the header shows the menu chosen in its settings or else the store's `main-menu`, the footer its own or else `footer` | `src/sections/header.tsx`, `src/sections/footer.tsx` |

Every section has presets and an empty state. The storefront's theme playground renders all of them and every template (`apps/storefront/README.md`). `src/theme.test.tsx` renders them with the SDK's sample store, checks the default templates and checks AA contrast for every color scheme of both presets.

| Entry | For | Holds |
| --- | --- | --- |
| `@sb/theme-base` (`src/theme.tsx`) | The storefront runtime | The theme definition and its sections, written with `@sb/theme-sdk` only |
| `@sb/theme-base/package` (`package.ts`) | The API, without React | The `ThemePackage`: slug, name, author, the manifest and the default templates |

`manifest.json` is generated: `pnpm --filter @sb/theme-base manifest` writes it, and `lint` fails when it is out of date. A change to the manifest or the default templates needs a new `version` in `src/theme.tsx`: a released version is never changed (the API logs a version recorded with another manifest and keeps the recorded one). `templates/*.json` are the documents a store receives when it installs the theme; `src/theme.test.tsx` checks them with `checkThemePackage`.
