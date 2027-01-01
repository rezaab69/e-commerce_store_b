# @sb/theme-sdk

The theme SDK (P3-WP1; [storefront §3–5](../../docs/architecture/05-storefront-and-theme-engine.md#3-theme-packages)): what a theme declares and renders with, the template document model that the API, the editor and the storefront share, and the contract between a section and its data.

## Entries

| Import | For | Holds |
| --- | --- | --- |
| `@sb/theme-sdk` | Themes, and nothing else they may import besides React and their own files | `defineTheme`, `defineSection`, `defineBlock`; the setting builders `s`; the primitives `Image`, `Money`, `Price`, `Link`, `RichText`, `Form`, `Block`; `css` for styles; `translator` for text; `currentStore`, `storeMoney`, `formatMoney`; the listing helpers `readListing`, `listingUrl`, `hasFilters`, `withoutFilters`, `LISTING_FIELDS`, `optionFieldValue`, `priceFieldValue`, `PRODUCT_SORTS` (P3-WP7); the storefront data types |
| `@sb/theme-sdk/client` | A theme's client components (`'use client'`) | `usePredictiveSearch` and the suggestion types (P3-WP7): suggestions asked of the store's `/search/suggest` once typing pauses, kept for the page's life, and never an answer to words left behind. `useCart` and the cart's types (P4-WP2): the shopper's cart from the store's `/cart/…` endpoints, changes shown at once and sent one at a time |
| `@sb/theme-sdk/document` | The API, the editor and the storefront runtime; no React | The manifest and its types; `validateTemplate`, `validateThemeSettings`; `resolveTemplate`, `resolveSettings`, `referencesOf`; `upgradeTemplate`, `migrateInstance`; the limits; `ThemePackage` and `checkThemePackage`, which checks that a theme's package has a valid document for every template type and section group; `STYLE_GROUPS`, `changeStyle` and `shownStyle` for the look of one element (ADR-031); the operations on several sections and blocks (`arrange.ts`, P5-WP11) |
| `@sb/theme-sdk/runtime` | The storefront only | `configureRenderContext`, `loadSection`, `runLoader`, `createStorefrontClient`, `tagStorefrontClient`, `trustedHtml`, `SectionFrame`; `LISTING_PARAMETERS` and the suggestion route's `SUGGEST_PATH` and types; the sample store (`sampleStorefront`, `sampleDocument`, `sampleReferences`, `sampleRoute`, `withSampleSettings`) for the playground and themes' tests |

A theme imports only the first two, `/client` in its client components. `createThemeConfig` in `@sb/config/eslint` refuses any other import in a theme's source, `/document` and `/runtime` included.

## Defining a section

```tsx
import { defineSection, Link, Price, s } from '@sb/theme-sdk';

export const featuredCollection = defineSection({
  type: 'featured-collection',
  name: 'sections.featuredCollection.name',
  maxPerTemplate: 5,
  settings: {
    heading: s.text({ label: 'Heading', default: 'Featured products' }),
    collection: s.collection({ label: 'Collection' }),
    count: s.range({ label: 'Products to show', min: 2, max: 12, default: 4 }),
    columns: s.select({ label: 'Columns on desktop', options: ['2', '3', '4'], default: '4' }),
  },
  presets: [{ name: 'Featured collection' }],
  async loader({ settings, storefront }) {
    if (settings.collection === null) return { products: [] };
    return { products: await storefront.collections.products(settings.collection, { limit: settings.count }) };
  },
  Component: ({ settings, data }) => (
    <section>
      <h2>{settings.heading}</h2>
      <ul data-columns={settings.columns}>
        {(data?.products ?? []).map((product) => (
          <li key={product.id}>
            <Link to={`/products/${product.handle}`}>{product.title}</Link>
            <Price price={product.price} compareAtPrice={product.compareAtPrice} />
          </li>
        ))}
      </ul>
    </section>
  ),
});
```

What the types infer, from the declarations alone:

- `settings.heading` is `string`: a setting with a default always has a value. `settings.collection` is `string | null`: a setting without one may be empty. `settings.columns` is `'2' | '3' | '4'`.
- An `s.image` setting arrives as `StorefrontImage | null` and an `s.link` as `ResolvedLink | null`: the runtime resolves the stored references before rendering. Resource settings stay identifiers for the loader to fetch. The loader gets the section's visible blocks too, typed by their `type`: `loader({ settings, blocks, storefront })`.
- `data` is what the loader returns, or `null` when the section has no loader, or when its loader failed or ran out of time (2 seconds by default). A component renders its empty state then; the page never fails.
- `blocks` is a union of the section's block types, each with its own typed `settings`.

Sections and blocks are named exports: the repository forbids default exports.

## Settings

The builders and what each stores are in storefront §4. Builders return frozen, serializable descriptors, so the manifest is plain JSON. In this version:

- `s.color` stores a hex color (`#rrggbb` or `#rrggbbaa`); references to a scheme's colors come with the color schemes of the base theme.
- `s.font` stores a kebab-case identifier; checking it against the curated catalog comes with P3.8.5.
- `s.text`, `s.textarea`, `s.richtext` and `s.html` have maximum lengths of 500, 5,000, 20,000 and 50,000 characters unless the theme sets one; product and collection lists hold at most 50 identifiers.
- `richtext` values are sanitized when they are written (the API, P3-WP2), and a component receives them as `RichTextHtml` (`null` when empty and without a default), which `RichText` renders; it renders nothing else.

## Template documents

`validateTemplate(document, manifest, { key, limits })` returns the document, upgraded to the current schema version, or every problem at once as `{ path, code, params? }` with a JSON Pointer path (RFC 6901) and a snake_case code an editor can translate. It checks the shape, the template key, the section types and the templates or groups they may appear in, `maxPerTemplate`, the blocks a section accepts and their `limit`, every setting value, and the limits (by default 25 sections per template and 50 blocks per section, NFR-SCAL-06; a plan may set lower ones).

`resolveTemplate` turns a valid document into what the runtime renders: defaults applied, references resolved, and disabled, unknown or misplaced sections skipped and reported.

Two kinds of migration:

- **Document format.** `TEMPLATE_UPGRADES` turns a document of an older `schemaVersion` into the current one; `validateTemplate` applies it. There is none yet: the format is at version 1.
- **Theme majors.** A theme's `migrations` map a stored instance from one major version to the next. `migrateInstance` applies those from the instance's version to the theme's, then validates the result.

## The manifest

`defineTheme` checks the whole theme and throws `ThemeDefinitionError` listing every problem. Its `manifest` is what the platform stores for each theme version (P3-WP2). A theme's build writes it:

```sh
sb-theme-manifest src/theme.ts manifest.json          # writes the manifest of the module's `theme` export
sb-theme-manifest src/theme.ts manifest.json --check  # fails when the committed manifest is stale
```

The command loads the theme through Vite's `runnerImport`, which is experimental in Vite 8.

## Primitives

They read the request's render context (locale, formatters, preview mode), which the runtime registers once with `configureRenderContext`: server components cannot read React context.

| Primitive | Does |
| --- | --- |
| `Image` | Width and height to reserve its space, a source set of the versions the API answers (`sizes`), lazy loading unless `priority`, the focal point as `object-position` |
| `Money`, `Price` | Amounts from minor units in the store's locale; a sale price with the regular price struck through and both named for screen readers; `from` for the lowest of several prices |
| `Link` | Store paths and safe addresses only (an unsafe one renders as text); carries the preview token through the store in draft mode |
| `RichText` | Sanitized HTML, never a raw string |
| `Form` | Forms whose action is a store path; in draft mode a GET form carries the preview token in a hidden field and a POST form in its address |
| `editable`, `editableAttributes`, and `setting` on `RichText` and `Link` | Marks an element whose whole content is one `text`, `textarea` or `richtext` setting, or whose `data-*` attributes hold a `color_scheme`, `alignment` or `spacing` one, so that the editor's preview shows a change at once. Nothing on live pages; a setting that is not marked waits for the server |
| `Block`, `blockAttributes` | The editor's data attributes on a block's element; the runtime wraps each section in `SectionFrame` |

## Styles and text

A theme declares its CSS with `css` in `defineTheme({ styles })` and each section's in `defineSection({ styles })`. The runtime joins them, the theme's first, into one stylesheet per theme version. The rules read the custom properties of the global settings (`--sb-color-accent`, …) and use logical properties only.

A theme's text is in `locales/<language>.json`, ICU messages with the same keys in every language; `defineTheme({ locales, defaultLocale })` refuses catalogs whose keys differ. Components call `translator<typeof en>()`, whose keys are checked against the source catalog when the theme compiles. Client components receive their text as props.

## Data

`StorefrontClient` is the interface a section's loader receives. The runtime wraps the real client in `tagStorefrontClient`, which records a cache tag (`product:<id>`, `collection:<id>`, ...) for every resource a page read, so a change invalidates exactly the pages that used it (storefront §8). The data types are derived from the Storefront API's contracts (`src/data/types.ts`), and `createStorefrontClient` makes the client from a typed API client over `STOREFRONT_ROUTES`; the caller decides its address, credential and caching. Menus and pages are the SDK's own types, and answer `null`, until the API has them (P3-WP6, P5).

## Checks

| Command | Does |
| --- | --- |
| `pnpm --filter @sb/theme-sdk test` | Unit tests, the type-level tests (`src/inference.test-d.ts`), the document corpus (`test/corpus.ts`) and the manifest command, with a 90 % coverage floor |
| `pnpm --filter @sb/theme-sdk lint` · `typecheck` | ESLint; the compiler |

`test/fixture-theme/` is a small theme that uses every kind of setting; the corpus validates its documents.
