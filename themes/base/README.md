# `@sb/theme-base`

The platform's reference theme, installed and published in every new store (P3-WP2). For now it is minimal: four global settings (background, text and accent colors, page width), a header, a footer and a rich-text section, and a document for every template type and section group. P3-WP5 builds it out ([storefront §14](../../docs/architecture/05-storefront-and-theme-engine.md)).

| Entry | For | Holds |
| --- | --- | --- |
| `@sb/theme-base` (`src/theme.tsx`) | The storefront runtime | The theme definition and its sections, written with `@sb/theme-sdk` only |
| `@sb/theme-base/package` (`package.ts`) | The API, without React | The `ThemePackage`: slug, name, author, the manifest and the default templates |

`manifest.json` is generated: `pnpm --filter @sb/theme-base manifest` writes it, and `lint` fails when it is out of date. A change to the manifest or the default templates needs a new `version` in `src/theme.tsx`: a released version is never changed (the API logs a version recorded with another manifest and keeps the recorded one). `templates/*.json` are the documents a store receives when it installs the theme; `src/theme.test.tsx` checks them with `checkThemePackage`.
